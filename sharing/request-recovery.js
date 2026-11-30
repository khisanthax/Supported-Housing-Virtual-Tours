// Retry one safe read or explicitly idempotent write, including a lost response body.
export async function recoverRequest(url, options = {}, read = response => response.json()) {
  const method=(options.method || 'GET').toUpperCase();
  if (!['GET','HEAD'].includes(method) && !new Headers(options.headers).get('Idempotency-Key'))
    throw Error('A retryable write needs an operation identifier.');
  for (let attempt = 0; ; attempt++) {
    let response;
    try {
      const signal=options.signal ?? (typeof AbortSignal.timeout==='function' ? AbortSignal.timeout(method==='GET'?30000:90000) : undefined);
      response = await fetch(url, {cache:'no-store', ...options, signal});
      if (response.ok) return await read(response);
    } catch (cause) {
      response = undefined;
      if (options.signal?.aborted || cause.name === 'AbortError') throw cause;
      if (attempt) throw Object.assign(Error('Connection interrupted. Try again.'), {temporary:true});
    }
    const status = response?.status;
    const transient = !status || [408,500,502,503,504,520,521,522,523,524].includes(status);
    const retryAfter = response?.headers.get('Retry-After');
    const delay = retryAfter == null ? 450 : /^\d+$/.test(retryAfter) ? Number(retryAfter)*1000 : Date.parse(retryAfter)-Date.now();
    if (attempt || !transient || !Number.isFinite(delay) || delay > 2500) {
      let message;
      try { message = (await response.json()).error; } catch {}
      throw Object.assign(Error(message || (status===429?'Too many requests. Please wait before trying again.':'Connection interrupted. Try again.')), {status,temporary:transient,retryAfter:retryAfter!=null});
    }
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,delay)));
  }
}
