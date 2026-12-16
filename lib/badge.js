// ツールバーのアイコンに、エラーか新しい資料の件数を表示する
export function countNewFiles(newFiles, sites) {
  return (sites || []).reduce((n, s) => {
    const c = newFiles?.[s.id];
    return n + (c ? c.added + c.updated : 0);
  }, 0);
}

export async function updateBadge() {
  const { syncStatus, newFiles, selectedSites } = await chrome.storage.local.get(['syncStatus', 'newFiles', 'selectedSites']);
  const files = countNewFiles(newFiles, selectedSites);
  const error = syncStatus?.error;
  await chrome.action.setBadgeBackgroundColor({ color: error ? '#d93025' : '#1e8e3e' });
  await chrome.action.setBadgeText({ text: error ? '!' : files ? String(files) : '' });
  const lines = ['TACT Helper'];
  if (error) lines.push(error);
  if (files) lines.push(`新しい資料 ${files}件`);
  if (syncStatus?.urgent) lines.push(`3日以内の締切 ${syncStatus.urgent}件`);
  await chrome.action.setTitle({ title: lines.join('\n') });
}
