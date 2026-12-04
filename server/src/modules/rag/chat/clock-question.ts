/** 编排里实际会传给问答的工具。空的已发布列表仍只检索，避免旧智能体失去查库。 */
export function publishedToolNames(tools: string[] | null | undefined): string[] {
  const names = (tools ?? []).filter(
    (item) => item === 'search_kb' || item === 'clock',
  );
  return names.length ? names : ['search_kb'];
}
