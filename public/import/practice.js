// Sam's practice files, handed over the way your browser hands over your own: with their names, their days and their folders.
// From there on they go through the same door as everything else, so what you see is how it really works.
export async function samsFiles(part) {
  const get = async (name) => { const r = await fetch(`/practice/${name}`); if (!r.ok) throw new Error('The practice files did not load. Try again.'); return r; };
  const { files } = await (await get('pack.json')).json();
  return Promise.all(files.filter((f) => f.part === part).map(async (f) => {
    const file = new File([await (await get(f.file)).blob()], f.name, { lastModified: Date.parse(f.saved) });
    if (f.folder) file.folder = f.folder; // the same as a zip that Safari opened by itself
    return file;
  }));
}
