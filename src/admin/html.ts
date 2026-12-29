/** Morceau de HTML déjà sûr. Tout le reste est échappé par `html`. */
export class Safe {
  constructor(readonly text: string) {}
}
const SIGNES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function rendre(v: unknown): string {
  if (v instanceof Safe) return v.text;
  if (Array.isArray(v)) return v.map(rendre).join('');
  if (v === null || v === undefined || v === false) return '';
  return String(v).replace(/[&<>"']/g, (c) => SIGNES[c]);
}

export const html = (parts: TemplateStringsArray, ...values: unknown[]) => new Safe(parts.reduce((t, p, i) => t + p + (i < values.length ? rendre(values[i]) : ''), ''));

export const CSS = `
*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui,sans-serif;background:#fff;color:#000}
main{max-width:1000px;margin:auto;padding:24px}nav{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:24px}
nav a,button{border:0;border-radius:18px;padding:10px 18px;background:#dedede;color:#000;font:inherit;font-weight:600;text-decoration:none;cursor:pointer}
nav a.on,button.main{background:#000;color:#fff}button.danger{background:#c4162a;color:#fff}
section{background:#f2f2f2;border-radius:26px;padding:20px 24px;margin-bottom:20px}h1{font-size:30px;margin:0 0 16px}h2{font-size:20px;margin:0 0 12px}
label{display:inline-block;margin:0 16px 12px 0;font-size:14px;color:#636363}input,select{display:block;margin-top:4px;padding:9px 12px;border:1px solid #bbb;border-radius:12px;font:inherit;color:#000;background:#fff}
input[type=checkbox]{display:inline;width:20px;height:20px;vertical-align:middle}form.ligne{display:inline-block;margin:4px 6px 4px 0}
table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:10px 8px;border-top:1px solid #ddd;vertical-align:top}th{font-size:13px;color:#636363;border:0}
.petit{font-size:13px;color:#636363;word-break:break-word}.avis{background:#000;color:#fff}:focus-visible{outline:3px solid #000;outline-offset:3px}
@media(prefers-color-scheme:dark){body{background:#000;color:#fff}section{background:#161616}nav a,button{background:#2a2a2a;color:#fff}nav a.on,button.main,.avis{background:#fff;color:#000}input,select{background:#000;color:#fff;border-color:#555}td,th{border-color:#333}label,.petit,th{color:#a3a3a3}:focus-visible{outline-color:#fff}}
`;
