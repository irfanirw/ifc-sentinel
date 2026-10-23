// Project file — own format, versioned, tolerant migration (REQ-32).

export const FORMAT = 'ifc-sentinel-project';
export const VERSION = 1;

export function migrate(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Not a project file');
  let p = { ...raw };
  // v0: early drafts had no format/version and kept the name at the top level
  if (!p.format && (p.files || p.checks)) {
    p = { format: FORMAT, version: 0, project: { name: p.name || 'Untitled' }, ...p };
  }
  if (p.format !== FORMAT) throw new Error(`Unknown format "${p.format}"`);
  if ((p.version ?? 0) < 1) {
    p.project = { name: 'Untitled', gateway: 'design', ...(p.project || {}) };
    p.files = (p.files || []).map((f) => (typeof f === 'string' ? { name: f } : f));
    p.checks = p.checks || [];
    p.edits = p.edits || [];
    p.issues = p.issues || [];
    p.version = 1;
  }
  if (p.version > VERSION) p.warnings = [...(p.warnings || []), `Saved by a newer IFC Sentinel (v${p.version}); unknown fields are kept but ignored.`];
  p.project ||= { name: 'Untitled', gateway: 'design' };
  p.files ||= []; p.checks ||= []; p.edits ||= []; p.issues ||= []; p.selection ||= [];
  return p;
}

export const slugify = (s) => String(s || 'project').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'project';
