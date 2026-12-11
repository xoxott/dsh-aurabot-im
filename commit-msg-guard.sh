#!/usr/bin/env bash
# 拦住提交信息里的真实账号标识：wxid_xxx 与 9 位数字 selfId
msg_file="$1"
if grep -qE "wxid_[a-z0-9]{10,}|(^|[^0-9])[0-9]{9}([^0-9]|$)" "$msg_file"; then
  echo "拒绝提交：提交信息里疑似包含真实账号标识（wxid / selfId）。" >&2
  echo "请用占位符，例如 wxid_redacted_self、123456789。" >&2
  exit 1
fi
exit 0
