// The JSON answer of a request, or an Error with the server's own message.
export const okJson = (res) => res.json().catch(() => ({})).then((data) => {
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
});
