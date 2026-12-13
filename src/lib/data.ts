const DATA_URL =
  "https://raw.githubusercontent.com/toasty330x/toasty330x.github.io"

export async function loadData<T>(path: string): Promise<T> {
  const response = await fetch(`${DATA_URL}/${path}`)
  if (response.ok) return response.json()
  throw new Error(`HTTP ${response.status}`)
}
