export function getPythonBackendUrl(): string {
  const raw =
    process.env.PYTHON_BACKEND_URL ||
    process.env.NEXT_PUBLIC_BACKEND_URL ||
    "http://127.0.0.1:8000";
  return raw.replace(/\/+$/, "");
}
