// Einfacher Parser für E-Mails im Internet-Format (RFC 5322 / MIME), ausreichend für Text-Mails:
// Header, kodierte Betreffzeilen, quoted-printable, base64, multipart (text/plain bevorzugt).

function decodeBytes(buf, charset) {
  const cs = String(charset || 'utf-8').toLowerCase().replace(/^"|"$/g, '');
  try {
    return new TextDecoder(cs === 'latin1' ? 'iso-8859-1' : cs).decode(buf);
  } catch {
    return new TextDecoder('utf-8').decode(buf);
  }
}

function qpToBytes(s) {
  const clean = s.replace(/=\r?\n/g, '');
  const bytes = [];
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (c === '=' && /^[0-9A-F]{2}$/i.test(clean.slice(i + 1, i + 3))) {
      bytes.push(parseInt(clean.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(...Buffer.from(c, 'utf-8'));
    }
  }
  return Buffer.from(bytes);
}

// =?utf-8?Q?...?= und =?utf-8?B?...?=
export function decodeHeader(v) {
  let s = String(v || '');
  // Unkodierte 8-Bit-Header (UTF-8-Bytes, als latin1 gelesen) korrekt zurückwandeln
  if (/[\x80-\xff]/.test(s) && !/[^\x00-\xff]/.test(s)) {
    try {
      s = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(s, 'latin1'));
    } catch { /* war echtes latin1 */ }
  }
  return s
    .replace(/\?=\s+=\?/g, '?==?')
    .replace(/=\?([^?]+)\?([QqBb])\?([^?]*)\?=/g, (_, cs, enc, txt) => {
      const buf = enc.toUpperCase() === 'B' ? Buffer.from(txt, 'base64') : qpToBytes(txt.replace(/_/g, ' '));
      return decodeBytes(buf, cs);
    });
}

function parseHeaders(raw) {
  const headers = {};
  const unfolded = raw.replace(/\r?\n[ \t]+/g, ' ');
  for (const line of unfolded.split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const k = line.slice(0, i).trim().toLowerCase();
    const v = line.slice(i + 1).trim();
    if (!(k in headers)) headers[k] = v;
  }
  return headers;
}

function param(header, name) {
  const m = String(header || '').match(new RegExp(`${name}\\s*=\\s*("([^"]*)"|[^;\\s]+)`, 'i'));
  return m ? (m[2] ?? m[1]) : null;
}

function splitHeadBody(raw) {
  const m = raw.match(/\r?\n\r?\n/);
  if (!m) return [raw, ''];
  return [raw.slice(0, m.index), raw.slice(m.index + m[0].length)];
}

function decodePart(headers, body) {
  const enc = String(headers['content-transfer-encoding'] || '').toLowerCase();
  const charset = param(headers['content-type'], 'charset') || 'utf-8';
  let buf;
  if (enc === 'base64') buf = Buffer.from(body.replace(/\s+/g, ''), 'base64');
  else if (enc === 'quoted-printable') buf = qpToBytes(body);
  else buf = Buffer.from(body, 'latin1'); // Rohbytes 1:1
  return decodeBytes(buf, charset);
}

function htmlToText(html) {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractText(headers, body, depth = 0) {
  const ct = String(headers['content-type'] || 'text/plain').toLowerCase();
  if (ct.startsWith('multipart/') && depth < 5) {
    const boundary = param(headers['content-type'], 'boundary');
    if (!boundary) return { plain: body, html: null };
    const parts = body.split(new RegExp(`--${boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:--)?\\s*`)).slice(1);
    let plain = null;
    let html = null;
    for (const p of parts) {
      if (!p.trim()) continue;
      const [h, b] = splitHeadBody(p);
      const ph = parseHeaders(h);
      if (/attachment/i.test(ph['content-disposition'] || '')) continue;
      const r = extractText(ph, b, depth + 1);
      plain ??= r.plain;
      html ??= r.html;
    }
    return { plain, html };
  }
  if (ct.startsWith('text/html')) return { plain: null, html: decodePart(headers, body) };
  if (ct.startsWith('text/')) return { plain: decodePart(headers, body), html: null };
  return { plain: null, html: null };
}

// raw: Text der Mail (als latin1-String gelesen, damit Bytes erhalten bleiben)
export function parseEml(raw) {
  const [head, body] = splitHeadBody(String(raw));
  const h = parseHeaders(head);
  const { plain, html } = extractText(h, body);
  const text = (plain ?? (html ? htmlToText(html) : '')).replace(/\r\n/g, '\n').trim();
  return {
    from: decodeHeader(h.from),
    to: decodeHeader(h.to),
    subject: decodeHeader(h.subject),
    date: h.date || null,
    message_id: (h['message-id'] || '').replace(/[<>]/g, '') || null,
    body: text,
  };
}
