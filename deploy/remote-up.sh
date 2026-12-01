#!/bin/sh
# ECS 上由 GitHub Actions 调用。
# 读取 /opt/wu-rag/.env，登录杭州内网镜像仓库，先起 Milvus，再拉取业务镜像并启动。
# 环境变量 SEED=true 时灌入初始管理员。每次普通发布不要设它，否则 admin 密码会回到 123456。

set -eu
cd /opt/wu-rag
chmod 600 .env

if docker info >/dev/null 2>&1; then
  DOCKER=docker
else
  DOCKER="sudo docker"
fi

# 逐行导出 .env。值里可以有 # 和 $，不能有换行。
while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in
    ''|\#*) continue ;;
  esac
  key=${line%%=*}
  val=${line#*=}
  export "$key=$val"
done < .env

registry_host=$(printf '%s\n' "$WU_RAG_REGISTRY" | cut -d/ -f1)
printf '%s' "$ACR_PASSWORD" | $DOCKER login "$registry_host" --username "$ACR_USERNAME" --password-stdin

# Docker Hub 在国内经常被对端重置连接。同一条命令最多试 3 次。
retry() {
  n=0
  until "$@"; do
    n=$((n + 1))
    if [ "$n" -ge 3 ]; then
      return 1
    fi
    echo "拉取失败，20 秒后重试 ($n/3)" >&2
    sleep 20
  done
}

# 从个人仓库取出镜像，改回 compose 里原来的名字。ECS 不再访问 Docker Hub。
mirror_as() {
  retry $DOCKER pull "$WU_RAG_REGISTRY/$1"
  $DOCKER tag "$WU_RAG_REGISTRY/$1" "$2"
}
mirror_as "milvus:v3.0.3" "milvusdb/milvus:v3.0.3"
mirror_as "milvus-minio:2024-12-18" "milvusdb/minio:RELEASE.2024-12-18T13-15-44Z"
mirror_as "pgvector:pg16" "pgvector/pgvector:pg16"

# 单独的项目名，避免和主栈 wu-rag 互相删容器。网络名仍是 milvus。
retry $DOCKER compose -p wu-rag-milvus -f docker-compose.milvus.yml up -d etcd minio standalone
retry $DOCKER compose -f docker-compose.yaml -f docker-compose.deploy.yaml pull web server agent-server
retry $DOCKER compose -f docker-compose.yaml -f docker-compose.deploy.yaml up -d
$DOCKER image prune -f

if [ "${SEED:-false}" != "true" ]; then
  exit 0
fi

i=0
while [ "$i" -lt 36 ]; do
  if $DOCKER compose -f docker-compose.yaml -f docker-compose.deploy.yaml exec -T server \
    ./node_modules/.bin/tsx prisma/seed.ts; then
    exit 0
  fi
  i=$((i + 1))
  sleep 5
done

echo "seed failed" >&2
exit 1
