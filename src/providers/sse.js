/** Parse a fetch Response body as Server-Sent Events → yields {event, data}. */
export async function* sse(res) {
  const dec = new TextDecoder();
  let buf = '';
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.search(/\r?\n\r?\n/)) >= 0) {
      const raw = buf.slice(0, i);
      buf = buf.slice(i).replace(/^\r?\n\r?\n/, '');
      let event = 'message';
      const data = [];
      for (const line of raw.split(/\r?\n/)) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (data.length) yield { event, data: data.join('\n') };
    }
  }
}

export async function httpError(res, who) {
  let body = '';
  try { body = (await res.text()).slice(0, 500); } catch {}
  const e = new Error(`${who} error ${res.status}: ${body}`);
  e.status = res.status;
  return e;
}

/** fetch with retry on 429/5xx and network errors (exponential backoff). */
export async function fetchRetry(url, init, who, tries = 3) {
  let last;
  for (let n = 0; n < tries; n++) {
    try {
      const res = await fetch(url, init);
      if (res.ok) return res;
      if (res.status !== 429 && res.status < 500) throw await httpError(res, who);
      last = await httpError(res, who);
    } catch (e) {
      if (e.status && e.status < 500 && e.status !== 429) throw e;
      if (init.signal?.aborted) throw e;
      last = e;
    }
    await new Promise((r) => setTimeout(r, 600 * 2 ** n));
  }
  throw last;
}
