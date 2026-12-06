"""测试环境。假模型的对话不要发到 LangSmith。"""

import os

os.environ["LANGSMITH_TRACING"] = "false"
