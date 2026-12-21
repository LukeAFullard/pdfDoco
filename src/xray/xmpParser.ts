export interface ParsedXmp {
  creators: string[];
  producer?: string;
  creatorTool?: string;
  authorsPosition?: string;
  rightsOwner?: string;
  title?: string;
  description?: string;
  createDate?: string;
  modifyDate?: string;
  history: string[];
  derivedFrom?: string;
  documentId?: string;
  instanceId?: string;
}

function trunc(s: string, max = 200): string {
  const clean = s.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function matchTagValues(xml: string, tag: string): string[] {
  const escaped = tag.replace(":", "\\:");
  const vals: string[] = [];
  const blockRe = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)</${escaped}>`, "gi");
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(xml)) !== null) {
    const inner = m[1];
    const liMatches = [...inner.matchAll(/<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/gi)];
    if (liMatches.length > 0) {
      for (const li of liMatches) {
        const txt = decodeXmlEntities(li[1].replace(/<[^>]+>/g, " "));
        if (txt.trim()) vals.push(trunc(txt));
      }
    } else {
      const txt = decodeXmlEntities(inner.replace(/<[^>]+>/g, " "));
      if (txt.trim()) vals.push(trunc(txt));
    }
  }
  const attrRe = new RegExp(`\\b${escaped}\\s*=\\s*"([^"]*)"`, "gi");
  while ((m = attrRe.exec(xml)) !== null) {
    const txt = decodeXmlEntities(m[1]);
    if (txt.trim()) vals.push(trunc(txt));
  }
  return [...new Set(vals)];
}

/**
 * Parses an XMP XML packet safely on both the main thread (DOMParser when available)
 * and inside workers / Node (attribute + element scanner).
 */
export function parseXmpPacket(xml: string | undefined): ParsedXmp | null {
  if (!xml || !xml.trim()) return null;

  const creators = matchTagValues(xml, "dc:creator");
  const producer = matchTagValues(xml, "pdf:Producer")[0];
  const creatorTool = matchTagValues(xml, "xmp:CreatorTool")[0];
  const authorsPosition = matchTagValues(xml, "photoshop:AuthorsPosition")[0];
  const rightsOwner = matchTagValues(xml, "xmpRights:Owner")[0];
  const title = matchTagValues(xml, "dc:title")[0];
  const description = matchTagValues(xml, "dc:description")[0];
  const createDate = matchTagValues(xml, "xmp:CreateDate")[0];
  const modifyDate = matchTagValues(xml, "xmp:ModifyDate")[0];
  const derivedFrom = matchTagValues(xml, "xmpMM:DerivedFrom")[0] ||
    (xml.includes("xmpMM:DerivedFrom") ? "Present" : undefined);
  const documentId = matchTagValues(xml, "xmpMM:DocumentID")[0];
  const instanceId = matchTagValues(xml, "xmpMM:InstanceID")[0];

  // Parse xmpMM:History items (both attribute and child-tag forms)
  const history: string[] = [];
  const histBlock = xml.match(/<xmpMM:History[^>]*>([\s\S]*?)<\/xmpMM:History>/i);
  if (histBlock) {
    const items = [...histBlock[1].matchAll(/<rdf:li([^>]*)>([\s\S]*?)<\/rdf:li>|<rdf:li([^>]*)\/>/gi)];
    for (const item of items) {
      const attrs = item[1] || item[3] || "";
      const body = item[2] || "";
      const combined = `${attrs} ${body}`;
      const action =
        combined.match(/stEvt:action\s*=\s*"([^"]+)"/i)?.[1] ??
        combined.match(/<stEvt:action[^>]*>([^<]+)<\/stEvt:action>/i)?.[1];
      const when =
        combined.match(/stEvt:when\s*=\s*"([^"]+)"/i)?.[1] ??
        combined.match(/<stEvt:when[^>]*>([^<]+)<\/stEvt:when>/i)?.[1];
      const agent =
        combined.match(/stEvt:softwareAgent\s*=\s*"([^"]+)"/i)?.[1] ??
        combined.match(/<stEvt:softwareAgent[^>]*>([^<]+)<\/stEvt:softwareAgent>/i)?.[1];
      const parts = [action, agent, when].filter(Boolean);
      history.push(parts.length > 0 ? trunc(parts.join(" · ")) : "Save entry");
    }
  }

  return {
    creators,
    producer,
    creatorTool,
    authorsPosition,
    rightsOwner,
    title,
    description,
    createDate,
    modifyDate,
    history,
    derivedFrom,
    documentId,
    instanceId,
  };
}
