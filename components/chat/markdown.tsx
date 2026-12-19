"use client";

import { memo, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import rehypeHighlight from "rehype-highlight";
import { useI18n } from "../i18n-provider";
import { Icon } from "../icons";

function textOf(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && typeof node === "object" && "props" in node) return textOf((node as { props: { children?: React.ReactNode } }).props.children);
  return "";
}

function CodeBlock({ children, ...props }: React.HTMLAttributes<HTMLPreElement>) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const child = Array.isArray(children) ? children[0] : children;
  const className = (child as { props?: { className?: string } })?.props?.className ?? "";
  const lang = /language-([\w+-]+)/.exec(className)?.[1] ?? "";
  const copy = async () => {
    await navigator.clipboard.writeText(textOf(children));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="group relative">
      <div className="flex items-center justify-between rounded-t-xl border border-b-0 border-line bg-soft px-3 py-1 text-xs text-muted" dir="ltr">
        <span>{lang}</span>
        <button type="button" onClick={copy} className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-hover hover:text-fg" aria-label={t("common.copy")}>
          {copied ? <Icon.Check size={14} /> : <Icon.Copy size={14} />} {copied ? t("common.copied") : t("common.copy")}
        </button>
      </div>
      <pre {...props} className="!mt-0 !rounded-t-none">{children}</pre>
    </div>
  );
}

const components: Components = {
  pre: CodeBlock,
  // External links open safely in a new tab; javascript: and other unsafe URLs are stripped by react-markdown.
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow ugc">{children}</a>
  ),
  // Remote images are not loaded (privacy and CSP); show them as links instead.
  img: ({ src, alt }) => (typeof src === "string" ? <a href={src} target="_blank" rel="noopener noreferrer nofollow">{alt || src}</a> : null),
};

/** Renders model output. Raw HTML is never rendered (react-markdown escapes it), preventing XSS. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="prose-nx" dir="auto">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: true }]]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: false, trust: false }], [rehypeHighlight, { detect: true, ignoreMissing: true }]]}
        components={components}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});
