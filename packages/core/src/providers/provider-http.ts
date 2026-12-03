/** Provider credentials and prompts must only reach the endpoint selected by the user. */
export async function fetchProviderEndpoint(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const response = await fetchImpl(url, { ...init, redirect: "manual" });
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel().catch(() => {});
    throw new Error(
      "Provider endpoint returned a redirect. Configure the final endpoint URL directly; redirects are blocked to protect credentials and prompts.",
    );
  }
  return response;
}
