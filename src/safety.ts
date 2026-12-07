import type { Candidate } from "./types.js";

const destructiveWords = [
  "delete",
  "remove",
  "destroy",
  "erase",
  "drop",
  "reset",
  "purchase",
  "buy",
  "pay",
  "checkout",
  "subscribe",
  "unsubscribe",
  "send",
  "submit",
  "publish",
  "logout",
  "sign out",
  "删除",
  "移除",
  "清空",
  "重置",
  "购买",
  "支付",
  "提交",
  "发布",
  "发送",
  "退出"
];

const destructivePattern = new RegExp(
  `(?:^|\\b|\\s)(?:${destructiveWords.map(escapeRegExp).join("|")})(?:$|\\b|\\s)`,
  "i"
);

export function safetyReason(
  candidate: Candidate,
  startUrl: URL,
  includeDestructive: boolean,
  allowExternal: boolean
): string | undefined {
  if (!includeDestructive && destructivePattern.test(candidate.label)) {
    return "potentially destructive action";
  }

  if (!includeDestructive && candidate.submitsForm) {
    return "form submission is skipped by default";
  }

  if (!candidate.href) {
    return undefined;
  }

  let target: URL;
  try {
    target = new URL(candidate.href, startUrl);
  } catch {
    return "invalid link target";
  }

  if (!["http:", "https:"].includes(target.protocol)) {
    return `unsupported link protocol ${target.protocol}`;
  }

  if (!allowExternal && target.origin !== startUrl.origin) {
    return `external navigation to ${target.origin}`;
  }

  return undefined;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
