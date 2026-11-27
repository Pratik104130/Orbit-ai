// Small, safe markdown renderer (no dependencies). All text is HTML-escaped first.
(function (root) {
  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function inline(text) {
    let t = esc(text);
    const codes = [];
    t = t.replace(/`([^`]+)`/g, (m, c) => { codes.push(c); return "\u0001" + (codes.length - 1) + "\u0001"; });
    t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    t = t.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
    t = t.replace(/~~([^~]+)~~/g, "<del>$1</del>");
    t = t.replace(/==([^=]+)==/g, "<mark>$1</mark>");
    t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    t = t.replace(/\u0001(\d+)\u0001/g, (m, i) => "<code>" + codes[i] + "</code>");
    return t;
  }

  const isTableSep = (l) => l.includes("-") && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
  function splitRow(l) {
    l = l.trim();
    if (l.startsWith("|")) l = l.slice(1);
    if (l.endsWith("|")) l = l.slice(0, -1);
    return l.split("|").map((c) => c.trim());
  }


  /* ---------- syntax highlighting for code blocks ---------- */
  const W = (str) => new Set(str.split(" "));
  const KW = {
    py: W("and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case"),
    js: W("async await break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return static super switch throw try typeof var void while with yield interface type enum implements namespace declare readonly public private protected abstract as"),
    c: W("abstract auto break case catch char class const continue default delete do double else enum explicit export extern final finally float for fn func go goto if impl implements import in inline instanceof int interface let long loop match mod mut namespace new override package private protected pub public return short signed sizeof static struct super switch template this throw throws trait try typedef typename union unsigned use using var virtual void volatile while where yield def val fun when object data string bool byte readonly select defer chan range map foreach echo function"),
    sql: W("select from where and or not insert into values update set delete create table alter drop index join left right inner outer full on group by order having limit offset as distinct union all null is in like between case when then else end primary key foreign references default unique count sum avg min max asc desc"),
    sh: W("if then elif else fi for while until do done case esac in function select time return exit break continue export local readonly unset echo cd ls cat grep sed awk sudo apt git npm pip python node curl wget mkdir rm cp mv chmod chown source alias"),
  };
  const LIT = W("true false null undefined None True False nil NULL NaN Infinity this self super void");
  const ALIAS = { js: "js", javascript: "js", jsx: "js", ts: "js", typescript: "js", tsx: "js", node: "js", mjs: "js",
    py: "py", python: "py", python3: "py", sh: "sh", bash: "sh", shell: "sh", zsh: "sh", console: "sh", terminal: "sh",
    java: "c", c: "c", cpp: "c", "c++": "c", cs: "c", csharp: "c", go: "c", golang: "c", rust: "c", rs: "c", kotlin: "c", swift: "c", php: "c", dart: "c", scala: "c",
    sql: "sql", mysql: "sql", postgres: "sql", postgresql: "sql", json: "json", jsonc: "json",
    html: "html", xml: "html", svg: "html", vue: "html", css: "css", scss: "css", less: "css",
    yaml: "yaml", yml: "yaml", toml: "yaml", ini: "yaml" };

  const span = (cls, t) => '<span class="tok-' + cls + '">' + esc(t) + "</span>";

  function hlGeneric(code, fam) {
    const comment = fam === "py" || fam === "sh" ? "#[^\\n]*" : fam === "sql" ? "--[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/" : "\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/";
    const str = (fam === "py" ? '"""[\\s\\S]*?"""|\'\'\'[\\s\\S]*?\'\'\'|' : "") +
      (fam === "js" ? "`(?:\\\\[\\s\\S]|[^`\\\\])*`|" : "") +
      '(?:[rbfRBF]{1,2})?"(?:\\\\.|[^"\\\\\\n])*"|(?:[rbfRBF]{1,2})?\'(?:\\\\.|[^\'\\\\\\n])*\'';
    const re = new RegExp("(" + comment + ")|(" + str + ")|(\\$\\{?[A-Za-z_]\\w*\\}?)|(\\b0x[0-9a-fA-F]+\\b|\\b\\d+(?:\\.\\d+)?(?:e[+-]?\\d+)?\\b)|(@[A-Za-z_][\\w.]*)|([A-Za-z_$][\\w$]*)", "g");
    const kws = KW[fam];
    let out = "", last = 0, m, prevKw = "";
    while ((m = re.exec(code))) {
      out += esc(code.slice(last, m.index));
      last = re.lastIndex;
      const t = m[0];
      if (m[1]) out += span("com", t);
      else if (m[2]) out += span("str", t);
      else if (m[3]) out += fam === "sh" ? span("var", t) : esc(t);
      else if (m[4]) out += span("num", t);
      else if (m[5]) out += span("fn", t);
      else {
        const lower = fam === "sql" ? t.toLowerCase() : t;
        const next = code.slice(re.lastIndex).match(/^\s*(.)/);
        if (kws.has(lower)) { out += span("kw", t); prevKw = lower; last = re.lastIndex; continue; }
        if (LIT.has(t)) out += span("lit", t);
        else if (/^(def|function|fn|func|fun)$/.test(prevKw) ) out += span("fn", t);
        else if (/^(class|interface|struct|enum|trait|type|namespace)$/.test(prevKw)) out += span("type", t);
        else if (next && next[1] === "(" && fam !== "sql") out += span("fn", t);
        else if (/^[A-Z][A-Za-z0-9_]*[a-z][A-Za-z0-9_]*$/.test(t)) out += span("type", t);
        else out += esc(t);
        prevKw = "";
        continue;
      }
      prevKw = "";
    }
    return out + esc(code.slice(last));
  }

  function hlJson(code) {
    const re = /("(?:\\.|[^"\\\n])*")(\s*:)?|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|\b(true|false|null)\b/g;
    let out = "", last = 0, m;
    while ((m = re.exec(code))) {
      out += esc(code.slice(last, m.index)); last = re.lastIndex;
      if (m[1]) out += m[2] ? span("prop", m[1]) + esc(m[2]) : span("str", m[1]);
      else if (m[3]) out += span("num", m[3]);
      else out += span("lit", m[4]);
    }
    return out + esc(code.slice(last));
  }

  function hlHtml(code) {
    const re = /(<!--[\s\S]*?-->)|(<\/?)([A-Za-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?>)/g;
    let out = "", last = 0, m;
    while ((m = re.exec(code))) {
      out += esc(code.slice(last, m.index)); last = re.lastIndex;
      if (m[1]) { out += span("com", m[1]); continue; }
      out += esc(m[2]) + span("tag", m[3]);
      out += m[4].replace(/("[^"]*"|'[^']*')|([\w:@.-]+)(?==)|([^"'\w]+|\w+)/g,
        (x, q, a, o) => q ? span("str", q) : a ? span("attr", a) : esc(o));
      out += esc(m[5]);
    }
    return out + esc(code.slice(last));
  }

  function hlCss(code) {
    const re = /(\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(#[0-9a-fA-F]{3,8}\b|-?\b\d*\.?\d+(?:px|em|rem|%|vh|vw|s|ms|deg|fr)?\b)|(@[\w-]+)|([A-Za-z-]+)(?=\s*:(?!:))|([.#][A-Za-z_][\w-]*)/g;
    let out = "", last = 0, m;
    while ((m = re.exec(code))) {
      out += esc(code.slice(last, m.index)); last = re.lastIndex;
      out += m[1] ? span("com", m[0]) : m[2] ? span("str", m[0]) : m[3] ? span("num", m[0]) :
        m[4] ? span("kw", m[0]) : m[5] ? span("prop", m[0]) : span("type", m[0]);
    }
    return out + esc(code.slice(last));
  }

  function hlYaml(code) {
    return code.split("\n").map((line) => {
      const c = line.match(/^(.*?)(\s+#.*|^#.*)$/);
      let body = c ? c[1] : line, com = c ? c[2] : "";
      const k = body.match(/^(\s*(?:-\s+)?)([A-Za-z0-9_.\-"']+)(\s*[:=])(.*)$/);
      let html;
      if (k) {
        const v = k[4].replace(/^(\s*)("[^"]*"|'[^']*')/, (x, sp, q) => esc(sp) + span("str", q));
        html = esc(k[1]) + span("prop", k[2]) + esc(k[3]) + (/span class/.test(v) ? v : esc(k[4]).replace(/\b(true|false|null)\b/g, '<span class="tok-lit">$1</span>').replace(/(^|\s)(-?\d+(?:\.\d+)?)(?=\s|$)/g, '$1<span class="tok-num">$2</span>'));
      } else html = esc(body);
      return html + (com ? span("com", com) : "");
    }).join("\n");
  }

  function highlightCode(code, lang) {
    const fam = ALIAS[String(lang || "").toLowerCase()];
    if (!fam || code.length > 20000) return esc(code);
    try {
      if (fam === "json") return hlJson(code);
      if (fam === "html") return hlHtml(code);
      if (fam === "css") return hlCss(code);
      if (fam === "yaml") return hlYaml(code);
      return hlGeneric(code, fam);
    } catch (e) { return esc(code); }
  }

  function codeHtml(b) {
    return '<div class="code-block"><div class="code-head"><span>' + esc(b.lang || "code") +
      '</span><button type="button" class="copy-code" data-action="copy-code">Copy</button></div>' +
      "<pre><code>" + highlightCode(b.code, b.lang) + "</code></pre></div>";
  }

  function renderMarkdown(src) {
    const blocks = [];
    src = String(src);
    if ((src.match(/```/g) || []).length % 2) src += "\n```"; // close a code block that was cut off
    src = src.replace(/```([\w+-]*)[^\S\n]*\n?([\s\S]*?)```/g, (m, lang, code) => {
      blocks.push({ lang, code: code.replace(/\n$/, "") });
      return "\n\u0000CODE" + (blocks.length - 1) + "\u0000\n";
    });
    const lines = src.split("\n");
    const out = [];
    const listRe = /^\s*([-*+]|\d+[.)])\s+(.*)$/;
    const codeRe = /^\u0000CODE(\d+)\u0000$/;
    const isStart = (idx) => {
      const l = lines[idx];
      return codeRe.test(l) || /^#{1,4}\s+/.test(l) || /^\s*(-{3,}|\*{3,})\s*$/.test(l) ||
        /^\s*>/.test(l) || listRe.test(l) ||
        (l.includes("|") && idx + 1 < lines.length && isTableSep(lines[idx + 1]));
    };
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      let m;
      if (!line.trim()) { i++; continue; }
      if ((m = line.match(codeRe))) { out.push(codeHtml(blocks[+m[1]])); i++; continue; }
      if ((m = line.match(/^(#{1,4})\s+(.*)$/))) {
        const n = m[1].length + 1;
        out.push("<h" + n + ">" + inline(m[2]) + "</h" + n + ">"); i++; continue;
      }
      if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { out.push("<hr>"); i++; continue; }
      if (/^\s*>/.test(line)) {
        const q = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) { q.push(lines[i].replace(/^\s*>\s?/, "")); i++; }
        out.push("<blockquote>" + q.map(inline).join("<br>") + "</blockquote>"); continue;
      }
      if (listRe.test(line)) {
        const ordered = /^\s*\d/.test(line);
        const items = [];
        while (i < lines.length && listRe.test(lines[i])) { items.push(lines[i].match(listRe)[2]); i++; }
        const tag = ordered ? "ol" : "ul";
        out.push("<" + tag + ">" + items.map((x) => "<li>" + inline(x) + "</li>").join("") + "</" + tag + ">"); continue;
      }
      if (line.includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        const head = splitRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes("|")) { rows.push(splitRow(lines[i])); i++; }
        out.push("<table><thead><tr>" + head.map((c) => "<th>" + inline(c) + "</th>").join("") + "</tr></thead><tbody>" +
          rows.map((r) => "<tr>" + r.map((c) => "<td>" + inline(c) + "</td>").join("") + "</tr>").join("") +
          "</tbody></table>");
        continue;
      }
      const para = [];
      while (i < lines.length && lines[i].trim() && (para.length === 0 || !isStart(i))) { para.push(lines[i]); i++; }
      out.push("<p>" + para.map(inline).join("<br>") + "</p>");
    }
    return out.join("");
  }

  root.renderMarkdown = renderMarkdown;
  root.highlightCode = highlightCode;
  if (typeof module !== "undefined") module.exports = { renderMarkdown, highlightCode };
})(typeof window !== "undefined" ? window : globalThis);
