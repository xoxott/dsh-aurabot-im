#!/usr/bin/env bash
# 凭据守卫：拦住"把敏感信息带进仓库"的常见路径。
#
# 安装（每个克隆各装一次）：
#   cp scripts/secret-guard.sh .git/hooks/commit-msg
#   cp scripts/secret-guard.sh .git/hooks/pre-push
#   chmod +x .git/hooks/commit-msg .git/hooks/pre-push
#
# 检查内容：
#   commit-msg  提交信息里出现真实 wxid（十位以上）或连续九位数字 → 拒绝
#   pre-push    remote URL 里嵌了 token、暂存区里出现凭据 → 拒绝
#   audit       只检查不拦截，输出当前仓库的风险点
#
# 背景：曾把 GitHub token 拼进 git remote URL（还落了 644 权限），
# 也曾在提交信息里写过真实账号标识，所以这两条都固化成检查。
set -uo pipefail

MODE="${1:-}"
# 作为 hook 调用时，$0 是 .git/hooks/commit-msg / pre-push，用它判断模式
case "$(basename "$0")" in
  commit-msg) MODE=commit-msg ;;
  pre-push)   MODE=pre-push ;;
esac
[ -z "$MODE" ] && MODE=audit

red() { printf '\033[31m%s\033[0m\n' "$*" >&2; }
dim() { printf '  %s\n' "$*"; }

# ── 检查 1：git remote 里是否嵌了凭证 ────────────────────────────────
check_remotes() {
  local bad=0 url
  while read -r url; do
    [ -n "$url" ] || continue
    case "$url" in
      *ghp_*|*x-access-token:*|*://*:*@*|*AKIA*)
        red "remote 里嵌了凭证：$(echo "$url" | sed -E 's#//[^@]*@#//***@#')"
        dim "改用纯 https：git remote set-url origin https://github.com/<owner>/<repo>.git"
        bad=1
        ;;
    esac
  done < <(git config --get-regexp '^remote\..*\.url$' 2>/dev/null | awk '{print $2}')
  return "$bad"
}

# ── 检查 2：暂存区里是否出现真实凭据 ──────────────────────────────────
check_staged() {
  local hits
  hits=$(git diff --cached --name-only 2>/dev/null | head -200 | xargs -r grep -lE \
    'ghp_[A-Za-z0-9]{30,}|sk-[A-Za-z0-9]{30,}|BEGIN [A-Z ]*PRIVATE KEY|AKIA[0-9A-Z]{16}' 2>/dev/null)
  if [ -n "$hits" ]; then
    red "暂存区里有疑似凭据："
    echo "$hits" | sed 's/^/    /' >&2
    dim "确认是占位符就用 git commit --no-verify 跳过；否则先移除。"
    return 1
  fi
  return 0
}

# ── 检查 3：提交信息里的账号标识 ──────────────────────────────────────
check_message() {
  local msg_file="$1"
  if grep -qE "wxid_[a-z0-9]{10,}|(^|[^0-9])[0-9]{9}([^0-9]|$)" "$msg_file"; then
    red "拒绝提交：提交信息里疑似包含真实账号标识（wxid / selfId）。"
    dim "请用占位符，例如 wxid_redacted_self、REDACTED_ID。"
    return 1
  fi
  return 0
}

case "$MODE" in
  commit-msg)
    check_message "${1:?缺少提交信息文件参数}" || exit 1
    ;;
  pre-push)
    ok=1
    check_remotes || ok=0
    check_staged  || ok=0
    [ "$ok" = 1 ] || exit 1
    ;;
  audit)
    echo "凭据审计（只检查，不拦截）："
    if check_remotes; then dim "✅ remote 无凭证"; fi
    if check_staged;  then dim "✅ 暂存区无凭据"; fi
    dim "提示：提交信息检查需作为 commit-msg 钩子运行"
    ;;
  *)
    echo "用法: $0 [commit-msg <文件>|pre-push|audit]" >&2
    exit 2
    ;;
esac
