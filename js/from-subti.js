// Mudanza desde Subti: sus proyectos y las tomas sin terminar pasan a ser proyectos de Takevo.
// Cada uno se borra de Subti solo después de comprobar que ha quedado guardado aquí.

import { listProjects as subtiList, getProject as subtiGet, deleteProject as subtiDelete } from '../subti/js/db.js';
import { STYLES } from '../subti/js/captions.js';
import { getProject, putProject, putAsset, getAsset, putTake, takesFor, deleteProject } from './storage.js';
import { normalize, newClip } from './model.js';
import { recoverRecordings, keepTake, keptTakes, dropTake } from './safety.js';

const dataUrl = (blob) => new Promise((resolve) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => resolve(null);
  r.readAsDataURL(blob);
});

/** Un proyecto de Subti (vídeo + palabras + estilo) como proyecto de Takevo. */
export async function convertSubti(p, id = `subti-${p.id}`) {
  const s = p.settings || {};
  const base = STYLES[s.style] || STYLES.pop;
  const asset = { id: `${id}-v`, projectId: id, kind: 'video', name: p.name, blob: p.file };
  const edit = normalize({
    main: [newClip({ id: asset.id, kind: 'video', duration: p.duration }, { asset: true })],
    words: { [asset.id]: (p.words || []).map((w) => ({ text: w.w, start: w.s, end: w.e })) },
    captions: {
      on: true, style: `a-${STYLES[s.style] ? s.style : 'pop'}`, size: s.size || 1, position: s.y ?? 0.7,
      maxWords: s.words ?? base.words, upper: s.upper ?? base.upper, accent: s.color || base.active || '#ffd400',
    },
    voice: { enhance: false, gate: false, volume: 1 },
  });
  const now = p.updated || p.created || Date.now();
  return {
    asset,
    project: {
      id, name: p.name, createdAt: p.created || now, updatedAt: now, script: '', splitMode: 'paragraphs', clips: {}, order: null,
      edit, duration: p.duration, thumb: p.thumb instanceof Blob ? await dataUrl(p.thumb) : null,
    },
  };
}

/** Guarda un proyecto convertido. Si falla a medias, no deja restos. */
export async function saveConverted({ project, asset }) {
  try {
    await putAsset(asset);
    await putProject(project);
    const back = await getAsset(asset.id);
    if (!(await getProject(project.id)) || back?.blob?.size !== asset.blob.size) throw new Error('El proyecto no se guardó entero');
  } catch (err) {
    await deleteProject(project.id).catch(() => {});
    throw err;
  }
}

/** @returns {Promise<{moved:number, failed:number, draft:{id:string,takes:number}|null}>} */
export async function moveFromSubti() {
  const out = { moved: 0, failed: 0, draft: null };
  for (const meta of await subtiList()) {
    try {
      const id = `subti-${meta.id}`;
      if (!(await getProject(id))) await saveConverted(await convertSubti(await subtiGet(meta.id), id));
      await subtiDelete(meta.id);
      out.moved++;
    } catch (err) {
      console.error('No se pudo traer de Subti', meta.name, err);
      out.failed++;
    }
  }
  // Tomas del teleprompter de Subti que no llegaron a unirse.
  await recoverRecordings('subti', async (rec, blob, duration) => {
    await keepTake({ id: rec.id, text: rec.text, blob, duration, created: rec.startedAt });
  });
  const kept = (await keptTakes()).sort((a, b) => a.created - b.created);
  if (kept.length) {
    const id = `subti-${kept[0].id}`;
    const now = Date.now();
    for (const [seg, t] of kept.entries()) {
      await putTake({ id: t.id, projectId: id, seg, blob: t.blob, mime: t.blob.type, duration: t.duration, createdAt: t.created, text: t.text });
    }
    if (!(await getProject(id))) {
      await putProject({
        id, name: 'Grabación de Subti', createdAt: now, updatedAt: now, script: kept.map((t) => t.text).join('\n\n'), splitMode: 'paragraphs',
        clips: Object.fromEntries(kept.map((t, i) => [i, { take: t.id }])), edit: {}, order: null,
      });
    }
    if ((await takesFor(id)).length >= kept.length) for (const t of kept) await dropTake(t.id);
    out.draft = { id, takes: kept.length };
  }
  return out;
}
