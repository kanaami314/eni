import DOMPurify from "dompurify";
import { marked } from "marked";
import { useEffect, useId, useMemo, useRef } from "react";

let mermaidReady: Promise<typeof import("mermaid").default> | undefined;
function loadMermaid() {
  // Mermaid は大きいので、図が出てきたときだけ読み込む
  mermaidReady ??= import("mermaid").then((m) => {
    m.default.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "base",
      flowchart: { useMaxWidth: true },
      themeVariables: {
        fontSize: "15px",
        fontFamily: "IBM Plex Sans JP, sans-serif",
        primaryColor: "#FFFFFF",
        primaryBorderColor: "#3949B8",
        primaryTextColor: "#1D2733",
        lineColor: "#5B6878",
        secondaryColor: "#E3E8F7",
        tertiaryColor: "#F4F6F9",
      },
    });
    return m.default;
  });
  return mermaidReady;
}

/** Markdown を表示する。```mermaid のブロックは図として描く */
export function Markdown({ source }: { source: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const uid = useId().replace(/:/g, "");
  const html = useMemo(() => {
    const raw = marked.parse(source || "", { async: false, gfm: true, breaks: true }) as string;
    return DOMPurify.sanitize(raw);
  }, [source]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const blocks = [...el.querySelectorAll<HTMLElement>("pre > code.language-mermaid")];
    if (!blocks.length) return;
    let alive = true;
    loadMermaid().then(async (mermaid) => {
      for (const [i, code] of blocks.entries()) {
        if (!alive) return;
        const pre = code.parentElement!;
        const holder = document.createElement("div");
        holder.className = "diagram";
        try {
          const { svg } = await mermaid.render(`m${uid}${i}${Date.now()}`, code.textContent ?? "");
          holder.innerHTML = DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true, html: true } });
        } catch (e) {
          holder.className = "diagram diagram-error";
          holder.textContent = `図を描けませんでした: ${(e as Error).message.split("\n")[0]}`;
        }
        if (alive && pre.isConnected) pre.replaceWith(holder);
      }
    });
    return () => {
      alive = false;
    };
  }, [html, uid]);

  if (!source.trim()) return <p className="quiet">本文はまだありません。</p>;
  return <div className="md" ref={ref} dangerouslySetInnerHTML={{ __html: html }} />;
}
