// Turns the technical reason behind an OK request into words anyone can judge.
const PLAIN = [
  [/approval settings|config set/i, 'Change its own safety settings'],
  [/hermes.*(home|store|config|env)|session\/credential store/i, 'Change or delete its own memory or settings'],
  [/exfiltration|credential file into/i, 'Send a file with keys in it to the internet'],
  [/SQL (DROP|DELETE|TRUNCATE)/i, 'Delete data from a database'],
  [/backup|shadow cop|volume (rm|data)/i, 'Delete backups or stored data'],
  [/recursive delete|delete in root|find -delete|-exec.* rm|xargs.*rm|destructive/i, 'Delete files for good'],
  [/git (reset|clean|branch force|force push)|rewrites remote/i, 'Throw away or overwrite changes in code'],
  [/git push/i, 'Publish code changes'],
  [/pipe .*(shell|powershell)|remote (content|script)|just-downloaded|immediate execution/i, 'Download or unpack a program and run it'],
  [/sensitive credential|\bssh\b|shell-rc|project env/i, 'Change a file that holds keys'],
  [/system (config|file)/i, 'Change a system file'],
  [/docker|podman|container|kill|stop|restart|gateway/i, 'Stop or remove something that is running'],
  [/format|disk|partition|fork bomb/i, 'Do something that could wipe a disk or freeze the machine'],
  [/chmod|chown|writable|permission/i, 'Change who can open some files'],
  [/script execution|heredoc|-[ce] flag|execute_code|interpreter/i, 'Run a small program it wrote'],
];
export function plainReason(description) {
  const d = String(description || '').trim();
  const hit = PLAIN.find(([re]) => re.test(d));
  return hit ? hit[1] : d ? d.charAt(0).toUpperCase() + d.slice(1) : 'Do something that needs your OK';
}
