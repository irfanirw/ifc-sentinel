// BCF 2.1 export / BCF 2.1 + 3.0 import (REQ-29).
// Issue model (app-side):
//   { guid, title, description, status, priority, stage, authority, author, createdAt, modifiedAt,
//     assignedTo, labels, comments:[{guid, author, date, text, role}], viewpoint:{ position, direction, up,
//     fov, type, snapshot, components:[ifcGuid] }, finding:{checkId, code} }

import { zip, unzip } from './zip.js';
import { uuid } from '../util/compat.js';
export { uuid };

const x = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));


function dataUrlToBytes(url) {
  const b64 = String(url).split(',')[1] || '';
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToDataUrl(bytes, mime = 'image/png') {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(s)}`;
}

// three.js world (y-up) → BCF/IFC (z-up): (x, y, z) → (x, −z, y)
const toBcf = (v) => [v[0], -v[2], v[1]];
const fromBcf = (v) => [v[0], v[2], -v[1]];
const pt = (tag, v) => `<${tag}><X>${v[0]}</X><Y>${v[1]}</Y><Z>${v[2]}</Z></${tag}>`;

function markupXml(t, vpGuid) {
  const comments = (t.comments || []).map((c) => `
  <Comment Guid="${x(c.guid)}">
    <Date>${x(c.date)}</Date>
    <Author>${x(c.author)}</Author>
    <Comment>${x(c.text)}</Comment>${vpGuid ? `
    <Viewpoint Guid="${vpGuid}"/>` : ''}
  </Comment>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<Markup xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <Topic Guid="${x(t.guid)}" TopicType="${x(t.type || 'Issue')}" TopicStatus="${x(t.status)}">
    <Title>${x(t.title)}</Title>
    <Priority>${x(t.priority)}</Priority>
    ${(t.labels || []).map((l) => `<Labels>${x(l)}</Labels>`).join('')}
    <CreationDate>${x(t.createdAt)}</CreationDate>
    <CreationAuthor>${x(t.author)}</CreationAuthor>
    <ModifiedDate>${x(t.modifiedAt || t.createdAt)}</ModifiedDate>
    <ModifiedAuthor>${x(t.modifiedBy || t.author)}</ModifiedAuthor>
    ${t.assignedTo ? `<AssignedTo>${x(t.assignedTo)}</AssignedTo>` : ''}
    <Stage>${x(t.stage || '')}</Stage>
    <Description>${x(t.description)}</Description>
  </Topic>${comments}${vpGuid ? `
  <Viewpoints Guid="${vpGuid}">
    <Viewpoint>viewpoint.bcfv</Viewpoint>
    <Snapshot>snapshot.png</Snapshot>
  </Viewpoints>` : ''}
</Markup>`;
}

function viewpointXml(t, vpGuid) {
  const vp = t.viewpoint || {};
  const pos = toBcf(vp.position || [0, 0, 0]);
  const dir = toBcf(vp.direction || [0, 0, -1]);
  const up = toBcf(vp.up || [0, 1, 0]);
  const comps = (vp.components || []).map((g) => `<Component IfcGuid="${x(g)}"/>`).join('');
  const cam = vp.type === 'ortho'
    ? `<OrthogonalCamera>${pt('CameraViewPoint', pos)}${pt('CameraDirection', dir)}${pt('CameraUpVector', up)}<ViewToWorldScale>${vp.scale || 20}</ViewToWorldScale></OrthogonalCamera>`
    : `<PerspectiveCamera>${pt('CameraViewPoint', pos)}${pt('CameraDirection', dir)}${pt('CameraUpVector', up)}<FieldOfView>${vp.fov || 45}</FieldOfView></PerspectiveCamera>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<VisualizationInfo Guid="${vpGuid}">
  <Components>
    <Selection>${comps}</Selection>
    <Visibility DefaultVisibility="true"/>
  </Components>
  ${cam}
</VisualizationInfo>`;
}

export function exportBcf(topics, { projectName = 'IFC Sentinel', projectId } = {}) {
  const files = [
    { name: 'bcf.version', data: '<?xml version="1.0" encoding="UTF-8"?>\n<Version VersionId="2.1"><DetailedVersion>2.1</DetailedVersion></Version>' },
    { name: 'project.bcfp', data: `<?xml version="1.0" encoding="UTF-8"?>\n<ProjectExtension><Project ProjectId="${x(projectId || uuid())}"><Name>${x(projectName)}</Name></Project><ExtensionSchema/></ProjectExtension>` },
  ];
  for (const t of topics) {
    const vpGuid = t.viewpoint ? (t.viewpoint.guid ||= uuid()) : null;
    files.push({ name: `${t.guid}/markup.bcf`, data: markupXml(t, vpGuid) });
    if (vpGuid) {
      files.push({ name: `${t.guid}/viewpoint.bcfv`, data: viewpointXml(t, vpGuid) });
      if (t.viewpoint.snapshot) files.push({ name: `${t.guid}/snapshot.png`, data: dataUrlToBytes(t.viewpoint.snapshot) });
    }
  }
  return zip(files);
}

const txt = (el, sel) => el?.querySelector(sel)?.textContent?.trim() ?? null;
const vec = (el, sel) => { const n = el?.querySelector(sel); return n ? [Number(txt(n, 'X')), Number(txt(n, 'Y')), Number(txt(n, 'Z'))] : null; };

export async function importBcf(buffer) {
  const files = await unzip(buffer);
  const dec = new TextDecoder();
  const parse = (bytes) => new DOMParser().parseFromString(dec.decode(bytes), 'application/xml');
  const version = files.has('bcf.version') ? parse(files.get('bcf.version')).documentElement.getAttribute('VersionId') : '2.1';
  const topics = [];
  const dirs = new Set([...files.keys()].filter((n) => n.endsWith('markup.bcf')).map((n) => n.slice(0, -'markup.bcf'.length)));
  for (const dir of dirs) {
    const doc = parse(files.get(`${dir}markup.bcf`));
    const topic = doc.querySelector('Topic');
    if (!topic) continue;
    const t = {
      guid: topic.getAttribute('Guid') || uuid(),
      type: topic.getAttribute('TopicType') || 'Issue',
      status: topic.getAttribute('TopicStatus') || 'Open',
      title: txt(topic, 'Title') || 'Untitled',
      priority: txt(topic, 'Priority') || 'Medium',
      labels: [...topic.querySelectorAll('Labels > Label, Labels')].map((l) => l.children.length ? null : l.textContent.trim()).filter(Boolean),
      createdAt: txt(topic, 'CreationDate') || new Date().toISOString(),
      author: txt(topic, 'CreationAuthor') || 'unknown',
      modifiedAt: txt(topic, 'ModifiedDate'),
      assignedTo: txt(topic, 'AssignedTo'),
      stage: txt(topic, 'Stage'),
      description: txt(topic, 'Description') || '',
      comments: [...doc.querySelectorAll('Markup > Comment, Comments > Comment')].map((c) => ({
        guid: c.getAttribute('Guid') || uuid(), date: txt(c, 'Date'), author: txt(c, 'Author'),
        text: c.querySelector(':scope > Comment')?.textContent?.trim() ?? txt(c, 'Comment') ?? '',
      })),
      imported: true,
    };
    t.authority = t.labels.find((l) => /^(BCA|URA|SCDF|LTA|NEA|NPARKS|PUB|IFC-SG)/i.test(l)) || null;
    const vpEl = doc.querySelector('Viewpoints, ViewPoint');
    const vpFile = txt(vpEl, 'Viewpoint') || 'viewpoint.bcfv';
    const snapFile = txt(vpEl, 'Snapshot') || 'snapshot.png';
    if (files.has(`${dir}${vpFile}`)) {
      const v = parse(files.get(`${dir}${vpFile}`));
      const cam = v.querySelector('PerspectiveCamera, OrthogonalCamera');
      const pos = vec(cam, 'CameraViewPoint'), dir2 = vec(cam, 'CameraDirection'), up = vec(cam, 'CameraUpVector');
      t.viewpoint = {
        guid: v.documentElement.getAttribute('Guid'),
        type: cam?.tagName === 'OrthogonalCamera' ? 'ortho' : 'persp',
        position: pos && fromBcf(pos), direction: dir2 && fromBcf(dir2), up: up && fromBcf(up),
        fov: Number(txt(cam, 'FieldOfView')) || 45,
        components: [...v.querySelectorAll('Selection > Component, Component')].map((c) => c.getAttribute('IfcGuid')).filter(Boolean),
      };
      if (t.viewpoint.position && t.viewpoint.direction) {
        const p = t.viewpoint.position, d = t.viewpoint.direction;
        t.viewpoint.target = [p[0] + d[0] * 10, p[1] + d[1] * 10, p[2] + d[2] * 10];
      }
    }
    if (files.has(`${dir}${snapFile}`)) {
      t.viewpoint ||= {};
      t.viewpoint.snapshot = bytesToDataUrl(files.get(`${dir}${snapFile}`));
    }
    topics.push(t);
  }
  return { version, topics };
}
