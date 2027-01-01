/**
 * Zero-dependency strict YAML subset parser for declarative preflight rule packs.
 * Supports: mappings, sequences of scalars/mappings, inline arrays [a, b],
 * double/single quoted strings with escapes, numbers, booleans, and # comments.
 */

                                                                                               

                   
                 
               
                 
 

function stripComment(line        )         {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      let escapes = 0;
      for (let j = i - 1; j >= 0 && line[j] === "\\"; j--) escapes++;
      if (escapes % 2 === 0) inDouble = !inDouble;
    } else if (ch === "#" && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(line[i - 1])) {
        return line.slice(0, i);
      }
    }
  }
  return line;
}

function parseScalar(raw        )            {
  const s = raw.trim();
  if (s === "" || s === "null" || s === "~") return null;
  if (s === "true") return true;
  if (s === "false") return false;

  if (s.startsWith("[") && s.endsWith("]")) {
    const inner = s.slice(1, -1).trim();
    if (inner === "") return [];
    const items              = [];
    let cur = "";
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if (ch === "'" && !inDouble) inSingle = !inSingle;
      else if (ch === '"' && !inSingle) {
        let escapes = 0;
        for (let j = i - 1; j >= 0 && inner[j] === "\\"; j--) escapes++;
        if (escapes % 2 === 0) inDouble = !inDouble;
      }
      if (ch === "," && !inSingle && !inDouble) {
        items.push(parseScalar(cur));
        cur = "";
      } else {
        cur += ch;
      }
    }
    if (cur.trim() !== "") items.push(parseScalar(cur));
    return items;
  }

  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    try {
      return JSON.parse(s)          ;
    } catch {
      return s.slice(1, -1);
    }
  }
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (/^-?\d+(\.\d+)?$/.test(s)) {
    return Number(s);
  }
  return s;
}

function splitKeyValue(text        )                          {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) {
      let escapes = 0;
      for (let j = i - 1; j >= 0 && text[j] === "\\"; j--) escapes++;
      if (escapes % 2 === 0) inDouble = !inDouble;
    } else if (ch === ":" && !inSingle && !inDouble) {
      if (i + 1 === text.length || /\s/.test(text[i + 1])) {
        const key = text.slice(0, i).trim();
        const val = text.slice(i + 1).trim();
        return [key, val];
      }
    }
  }
  return null;
}

const FORBIDDEN_YAML_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function createNullMap()                            {
  return Object.create(null)                             ;
}

function setSafeYamlProp(obj                           , key        , value           , lineNo        )       {
  if (FORBIDDEN_YAML_KEYS.has(key)) {
    throw new Error(`Forbidden YAML key '${key}' at line ${lineNo}`);
  }
  obj[key] = value;
}

function parseBlock(lines           , startIdx        , baseIndent        )                      {
  if (startIdx >= lines.length) return [null, startIdx];
  const first = lines[startIdx];
  if (first.text.startsWith("- ") || first.text === "-") {
    const arr              = [];
    let idx = startIdx;
    while (idx < lines.length && lines[idx].indent === baseIndent) {
      const cur = lines[idx];
      if (!cur.text.startsWith("- ") && cur.text !== "-") break;
      const rest = cur.text === "-" ? "" : cur.text.slice(2).trim();
      idx++;
      if (rest === "") {
        if (idx < lines.length && lines[idx].indent > baseIndent) {
          const [nested, nextIdx] = parseBlock(lines, idx, lines[idx].indent);
          arr.push(nested);
          idx = nextIdx;
        } else {
          arr.push(null);
        }
        continue;
      }
      const kv = splitKeyValue(rest);
      if (kv) {
        const obj = createNullMap();
        const [k, v] = kv;
        if (v !== "") {
          setSafeYamlProp(obj, k, parseScalar(v), cur.lineNo);
        } else if (
          idx < lines.length &&
          (lines[idx].indent > baseIndent + 2 ||
            (lines[idx].indent === baseIndent + 2 &&
              (lines[idx].text.startsWith("- ") || lines[idx].text === "-")))
        ) {
          const [nested, nextIdx] = parseBlock(lines, idx, lines[idx].indent);
          setSafeYamlProp(obj, k, nested, cur.lineNo);
          idx = nextIdx;
        } else {
          setSafeYamlProp(obj, k, null, cur.lineNo);
        }
        const childIndent = idx < lines.length && lines[idx].indent > baseIndent ? lines[idx].indent : baseIndent + 2;
        while (idx < lines.length && lines[idx].indent >= childIndent) {
          if (lines[idx].indent > childIndent) {
            throw new Error(`Unexpected indentation at line ${lines[idx].lineNo}`);
          }
          const subLine = lines[idx];
          const subKv = splitKeyValue(subLine.text);
          if (!subKv) {
            throw new Error(`Expected key: value at line ${subLine.lineNo}`);
          }
          const [sk, sv] = subKv;
          idx++;
          if (sv !== "") {
            setSafeYamlProp(obj, sk, parseScalar(sv), subLine.lineNo);
          } else if (
            idx < lines.length &&
            (lines[idx].indent > childIndent ||
              (lines[idx].indent === childIndent &&
                (lines[idx].text.startsWith("- ") || lines[idx].text === "-")))
          ) {
            const [nested, nextIdx] = parseBlock(lines, idx, lines[idx].indent);
            setSafeYamlProp(obj, sk, nested, subLine.lineNo);
            idx = nextIdx;
          } else {
            setSafeYamlProp(obj, sk, null, subLine.lineNo);
          }
        }
        arr.push(obj);
      } else {
        arr.push(parseScalar(rest));
      }
    }
    return [arr, idx];
  }

  const obj = createNullMap();
  let idx = startIdx;
  while (idx < lines.length && lines[idx].indent === baseIndent) {
    const cur = lines[idx];
    if (cur.text.startsWith("- ") || cur.text === "-") break;
    const kv = splitKeyValue(cur.text);
    if (!kv) {
      throw new Error(`Invalid YAML mapping line ${cur.lineNo}: ${cur.text}`);
    }
    const [k, v] = kv;
    idx++;
    if (v !== "") {
      setSafeYamlProp(obj, k, parseScalar(v), cur.lineNo);
    } else if (
      idx < lines.length &&
      (lines[idx].indent > baseIndent ||
        (lines[idx].indent === baseIndent &&
          (lines[idx].text.startsWith("- ") || lines[idx].text === "-")))
    ) {
      const [nested, nextIdx] = parseBlock(lines, idx, lines[idx].indent);
      setSafeYamlProp(obj, k, nested, cur.lineNo);
      idx = nextIdx;
    } else {
      setSafeYamlProp(obj, k, null, cur.lineNo);
    }
  }
  return [obj, idx];
}

export function parseSimpleYaml(text        )                          {
  const rawLines            = [];
  const split = text.replace(/\r\n/g, "\n").split("\n");
  for (let i = 0; i < split.length; i++) {
    const cleaned = stripComment(split[i]);
    if (cleaned.trim() === "") continue;
    const indent = cleaned.length - cleaned.trimStart().length;
    rawLines.push({ indent, text: cleaned.trim(), lineNo: i + 1 });
  }
  if (rawLines.length === 0) return createNullMap();
  const [val] = parseBlock(rawLines, 0, rawLines[0].indent);
  if (!val || typeof val !== "object" || Array.isArray(val)) {
    throw new Error("YAML document root must be a mapping");
  }
  return val                           ;
}


//# sourceURL=yaml.ts