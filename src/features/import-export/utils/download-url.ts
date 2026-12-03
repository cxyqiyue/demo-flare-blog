/** Shared with the browser: keep download links independent of task services. */
export function getExportDownloadUrl(taskId: string): string {
  return `/api/admin/export/download/${taskId}`;
}
