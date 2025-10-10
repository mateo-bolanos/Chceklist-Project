const express = require('express');
const path = require('path');
const fs = require('fs');
const dayjs = require('dayjs');
const PDFDocument = require('pdfkit');
const SVGtoPDF = require('svg-to-pdfkit');

const { db, initializeDatabase } = require('./database');

initializeDatabase();
const app = express();
const PORT = process.env.PORT || 4000;

app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const runAsync = (sql, params = []) => new Promise((resolve, reject) => {
  db.run(sql, params, function (err) {
    if (err) {
      reject(err);
    } else {
      resolve(this);
    }
  });
});

const getAsync = (sql, params = []) => new Promise((resolve, reject) => {
  db.get(sql, params, (err, row) => {
    if (err) {
      reject(err);
    } else {
      resolve(row);
    }
  });
});

const allAsync = (sql, params = []) => new Promise((resolve, reject) => {
  db.all(sql, params, (err, rows) => {
    if (err) {
      reject(err);
    } else {
      resolve(rows);
    }
  });
});

const allowedStatuses = new Set(['pending', 'completed', 'blocked', 'not_applicable']);
const allowedProjectStatuses = new Set(['in_progress', 'on_hold', 'completed', 'archived']);
const allowedPriorities = new Set(['normal', 'high', 'urgent']);

function safeJsonParse(value) {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch (_error) {
    return null;
  }
}

function formatStatusLabel(status) {
  if (!status) return '';
  return status
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function formatPriorityLabel(priority) {
  if (!priority) return '';
  return priority.charAt(0).toUpperCase() + priority.slice(1);
}

function formatChecklistStatus(status) {
  switch (status) {
    case 'completed':
      return 'Completed';
    case 'blocked':
      return 'Blocked';
    case 'not_applicable':
      return 'Not Applicable';
    case 'pending':
    default:
      return 'Pending';
  }
}

function describeLastAction(changeType, newValueJson) {
  if (!changeType) {
    return 'No activity recorded';
  }

  const parsed = safeJsonParse(newValueJson);

  switch (changeType) {
    case 'project_created':
      return 'Project created';
    case 'project_status':
      if (parsed && parsed.status) {
        return `Status set to ${formatStatusLabel(parsed.status)}`;
      }
      return 'Project status updated';
    case 'project_priority':
      if (parsed && parsed.priority) {
        return `Priority set to ${formatPriorityLabel(parsed.priority)}`;
      }
      return 'Project priority updated';
    case 'project_reset':
      return 'Project reset';
    case 'section_update':
      return 'Section notes updated';
    case 'checklist_update':
      if (parsed && parsed.status) {
        return `Checklist item marked ${formatChecklistStatus(parsed.status)}`;
      }
      return 'Checklist item updated';
    default:
      return 'Activity logged';
  }
}

function buildLastAction(changeType, newValue, changedAt, changedBy) {
  if (!changeType) {
    return null;
  }

  return {
    type: changeType,
    label: describeLastAction(changeType, newValue),
    changedAt,
    changedBy: changedBy || null
  };
}

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: dayjs().toISOString() });
});

app.get('/api/projects', async (req, res) => {


  try {
    const searchTerm = (req.query.search || '').trim();
    const filters = [];
    const params = [];

    if (searchTerm) {
      const like = `%${searchTerm}%`;
      filters.push(`(p.project_number LIKE ? OR p.notes LIKE ? OR EXISTS (SELECT 1 FROM dockets d2 WHERE d2.project_id = p.id AND d2.docket_number LIKE ?))`);
      params.push(like, like, like);
    }

    const whereClause = filters.length ? `WHERE ${filters.join(' AND ')}` : '';

    const rows = await allAsync(
      `SELECT
         p.id,
         p.project_number,
         p.status,
         p.priority,
         p.created_at,
         p.updated_at,
         IFNULL(progress.total_steps, totals.total_steps) AS total_steps,
         IFNULL(progress.completed_steps, 0) AS completed_steps,
         ROUND(IFNULL(progress.completed_steps, 0) * 100.0 / NULLIF(IFNULL(progress.total_steps, totals.total_steps), 0), 2) AS completion_percent,
         GROUP_CONCAT(d.docket_number, ', ') AS dockets,
         MAX(last_change.change_type) AS last_change_type,
         MAX(last_change.new_value) AS last_change_new_value,
         MAX(last_change.changed_by) AS last_change_by,
         MAX(last_change.changed_at) AS last_change_at
       FROM projects p
       CROSS JOIN (
         SELECT COUNT(*) AS total_steps FROM checklist_items
       ) totals
       LEFT JOIN (
         SELECT project_id,
                COUNT(*) AS total_steps,
                SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_steps,
                MAX(updated_at) AS last_activity
         FROM project_checklist_items
         GROUP BY project_id
       ) progress ON progress.project_id = p.id
       LEFT JOIN (
         SELECT cl.project_id,
                cl.change_type,
                cl.new_value,
                cl.changed_by,
                cl.changed_at
         FROM change_log cl
         WHERE cl.id = (
           SELECT cl2.id
           FROM change_log cl2
           WHERE cl2.project_id = cl.project_id
           ORDER BY cl2.changed_at DESC, cl2.id DESC
           LIMIT 1
         )
       ) last_change ON last_change.project_id = p.id
       LEFT JOIN dockets d ON d.project_id = p.id
       ${whereClause}
       GROUP BY p.id
       ORDER BY p.updated_at DESC`,
      params
    );

    const projects = rows.map((row) => {
      const lastAction = buildLastAction(
        row.last_change_type,
        row.last_change_new_value,
        row.last_change_at,
        row.last_change_by
      );

      return {
        id: row.id,
        projectNumber: row.project_number,
        status: row.status,
        priority: row.priority || 'normal',
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        totalSteps: row.total_steps || 0,
        completedSteps: row.completed_steps || 0,
        completionPercent: row.completion_percent || 0,
        dockets: row.dockets ? row.dockets.split(', ').filter(Boolean) : [],
        lastActionLabel: lastAction ? lastAction.label : null,
        lastActionAt: lastAction ? lastAction.changedAt : null,
        lastActionBy: lastAction ? lastAction.changedBy : null
      };
    });

    res.json({ projects });
  } catch (error) {
    console.error('Failed to list projects', error);
    res.status(500).json({ error: 'Failed to load projects' });
  }
});

app.get('/api/projects/:id', async (req, res) => {


  try {
    const projectId = Number(req.params.id);
    const project = await fetchProjectDetail(projectId);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }
    res.json(project);
  } catch (error) {
    console.error('Failed to load project', error);
    res.status(500).json({ error: 'Failed to load project' });
  }
});

app.post('/api/projects', async (req, res) => {
  const {
    projectNumber,
    notes = null,
    dockets = [],
    priority = 'normal'
  } = req.body || {};

  const requestedPriority = String((priority || 'normal')).toLowerCase();
  const normalizedPriority = allowedPriorities.has(requestedPriority) ? requestedPriority : 'normal';

  const trimmedNumber = (projectNumber || '').trim();
  if (!trimmedNumber) {
    return res.status(400).json({ error: 'Project number is required' });
  }

  if (!Array.isArray(dockets) || dockets.length === 0) {
    return res.status(400).json({ error: 'At least one docket number is required' });
  }

  const normalizedDockets = dockets
    .map((value) => (value || '').trim())
    .filter(Boolean)
    .map((value) => value.toUpperCase());

  if (!normalizedDockets.length) {
    return res.status(400).json({ error: 'Provide at least one valid docket number' });
  }

  const uniqueCheck = new Set(normalizedDockets);
  if (uniqueCheck.size !== normalizedDockets.length) {
    return res.status(400).json({ error: 'Duplicate docket numbers are not allowed' });
  }

  try {
    const existingProject = await getAsync('SELECT id FROM projects WHERE project_number = ?', [trimmedNumber]);
    if (existingProject) {
      return res.status(409).json({ error: 'Project number already exists' });
    }

    const placeholders = normalizedDockets.map(() => '?').join(',');
    const conflicts = await allAsync(
      `SELECT docket_number FROM dockets WHERE UPPER(docket_number) IN (${placeholders})`,
      normalizedDockets
    );

    if (conflicts.length) {
      return res.status(409).json({
        error: 'Some docket numbers are already in use',
        conflicts: conflicts.map((row) => row.docket_number)
      });
    }

    const timestamp = dayjs().toISOString();

    await runAsync('BEGIN');

    const projectInsert = await runAsync(
      'INSERT INTO projects (project_number, notes, status, priority, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      [trimmedNumber, notes, 'in_progress', normalizedPriority, timestamp, timestamp]
    );
    const projectId = projectInsert.lastID;

    for (let index = 0; index < normalizedDockets.length; index += 1) {
      const docketNumber = normalizedDockets[index];
      await runAsync(
        'INSERT INTO dockets (project_id, docket_number, is_primary) VALUES (?, ?, ?)',
        [projectId, docketNumber, index === 0 ? 1 : 0]
      );
    }

    const checklistItems = await allAsync('SELECT id FROM checklist_items ORDER BY section_id, sequence');
    for (const item of checklistItems) {
      await runAsync(
        'INSERT INTO project_checklist_items (project_id, checklist_item_id, status, note, updated_at) VALUES (?, ?, ?, ?, ?)',
        [projectId, item.id, 'pending', null, timestamp]
      );
    }

    const checklistSections = await allAsync('SELECT id FROM checklist_sections ORDER BY sequence');
    for (const section of checklistSections) {
      await runAsync(
        'INSERT OR IGNORE INTO project_section_notes (project_id, section_id, initials, notes, updated_at) VALUES (?, ?, ?, ?, ?)',
        [projectId, section.id, null, null, timestamp]
      );
    }

    await runAsync(
      'INSERT INTO change_log (project_id, change_type, old_value, new_value, changed_at) VALUES (?, ?, ?, ?, ?)',
      [projectId, 'project_created', null, JSON.stringify({ projectNumber: trimmedNumber, priority: normalizedPriority }), timestamp]
    );

    await runAsync('COMMIT');

    const projectDetail = await fetchProjectDetail(projectId);
    res.status(201).json(projectDetail);
  } catch (error) {
    try {
      await runAsync('ROLLBACK');
    } catch (rollbackError) {
      console.error('Rollback failed', rollbackError);
    }
    console.error('Failed to create project', error);
    res.status(500).json({ error: 'Failed to create project' });
  }
});

app.put('/api/projects/:id/checklist', async (req, res) => {
  const projectId = Number(req.params.id);
  const {
    items = [],
    sections = [],
    projectStatus = null,
    projectPriority = null,
    updatedBy = null
  } = req.body || {};

  try {
    const projectExists = await getAsync('SELECT id, status, priority FROM projects WHERE id = ?', [projectId]);
    if (!projectExists) {
      return res.status(404).json({ error: 'Project not found' });
    }

    const timestamp = dayjs().toISOString();

    await runAsync('BEGIN');

    if (Array.isArray(items)) {
      for (const entry of items) {
        const checklistItemId = Number(entry.checklistItemId);
        if (!checklistItemId) continue;
        const status = (entry.status || '').toLowerCase();
        const note = entry.note != null && entry.note !== '' ? String(entry.note) : null;

        if (!allowedStatuses.has(status)) {
          continue;
        }

        const existing = await getAsync(
          'SELECT status, note FROM project_checklist_items WHERE project_id = ? AND checklist_item_id = ?',
          [projectId, checklistItemId]
        );

        if (!existing) {
          continue;
        }

        const hasChange = existing.status !== status || (existing.note || null) !== note;
        if (!hasChange) {
          continue;
        }

        await runAsync(
          'UPDATE project_checklist_items SET status = ?, note = ?, updated_at = ?, updated_by = ? WHERE project_id = ? AND checklist_item_id = ?',
          [status, note, timestamp, updatedBy, projectId, checklistItemId]
        );

        await runAsync(
          'INSERT INTO change_log (project_id, checklist_item_id, change_type, old_value, new_value, changed_by, changed_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [
            projectId,
            checklistItemId,
            'checklist_update',
            JSON.stringify({ status: existing.status, note: existing.note }),
            JSON.stringify({ status, note }),
            updatedBy,
            timestamp
          ]
        );
      }
    }

    if (Array.isArray(sections)) {
      for (const sectionEntry of sections) {
        const sectionId = Number(sectionEntry.sectionId);
        if (!sectionId) continue;
        const initials = sectionEntry.initials != null && sectionEntry.initials !== '' ? String(sectionEntry.initials).toUpperCase() : null;
        const notes = sectionEntry.notes != null && sectionEntry.notes !== '' ? String(sectionEntry.notes) : null;

        const existing = await getAsync(
          'SELECT initials, notes FROM project_section_notes WHERE project_id = ? AND section_id = ?',
          [projectId, sectionId]
        );

        if (existing) {
          const hasChange = (existing.initials || null) !== initials || (existing.notes || null) !== notes;
          if (!hasChange) {
            continue;
          }

          await runAsync(
            'UPDATE project_section_notes SET initials = ?, notes = ?, updated_at = ? WHERE project_id = ? AND section_id = ?',
            [initials, notes, timestamp, projectId, sectionId]
          );

          await runAsync(
            'INSERT INTO change_log (project_id, checklist_item_id, change_type, old_value, new_value, changed_by, changed_at) VALUES (?, NULL, ?, ?, ?, ?, ?)',
            [
              projectId,
              'section_update',
              JSON.stringify({ initials: existing.initials, notes: existing.notes }),
              JSON.stringify({ initials, notes }),
              updatedBy,
              timestamp
            ]
          );
        } else {
          await runAsync(
            'INSERT INTO project_section_notes (project_id, section_id, initials, notes, updated_at) VALUES (?, ?, ?, ?, ?)',
            [projectId, sectionId, initials, notes, timestamp]
          );

          await runAsync(
            'INSERT INTO change_log (project_id, checklist_item_id, change_type, old_value, new_value, changed_by, changed_at) VALUES (?, NULL, ?, ?, ?, ?, ?)',
            [projectId, 'section_update', null, JSON.stringify({ initials, notes }), updatedBy, timestamp]
          );
        }
      }
    }

    let projectUpdated = false;

    if (projectStatus && allowedProjectStatuses.has(projectStatus)) {
      if (projectExists.status !== projectStatus) {
        await runAsync(
          'UPDATE projects SET status = ?, updated_at = ? WHERE id = ?',
          [projectStatus, timestamp, projectId]
        );

        await runAsync(
          'INSERT INTO change_log (project_id, checklist_item_id, change_type, old_value, new_value, changed_by, changed_at) VALUES (?, NULL, ?, ?, ?, ?, ?)',
          [
            projectId,
            'project_status',
            JSON.stringify({ status: projectExists.status }),
            JSON.stringify({ status: projectStatus }),
            updatedBy,
            timestamp
          ]
        );

        projectExists.status = projectStatus;
        projectUpdated = true;
      }
    }

    const normalizedProjectPriority = projectPriority ? String(projectPriority).toLowerCase() : null;
    if (normalizedProjectPriority && allowedPriorities.has(normalizedProjectPriority)) {
      if (projectExists.priority !== normalizedProjectPriority) {
        await runAsync(
          'UPDATE projects SET priority = ?, updated_at = ? WHERE id = ?',
          [normalizedProjectPriority, timestamp, projectId]
        );

        await runAsync(
          'INSERT INTO change_log (project_id, checklist_item_id, change_type, old_value, new_value, changed_by, changed_at) VALUES (?, NULL, ?, ?, ?, ?, ?)',
          [
            projectId,
            'project_priority',
            JSON.stringify({ priority: projectExists.priority }),
            JSON.stringify({ priority: normalizedProjectPriority }),
            updatedBy,
            timestamp
          ]
        );

        projectExists.priority = normalizedProjectPriority;
        projectUpdated = true;
      }
    }

    if (!projectUpdated) {
      await runAsync('UPDATE projects SET updated_at = ? WHERE id = ?', [timestamp, projectId]);
    }
    await runAsync('COMMIT');

    const projectDetail = await fetchProjectDetail(projectId);
    res.json(projectDetail);
  } catch (error) {
    try {
      await runAsync('ROLLBACK');
    } catch (rollbackError) {
      console.error('Rollback failed', rollbackError);
    }
    console.error('Failed to update checklist', error);
    res.status(500).json({ error: 'Failed to update checklist', detail: error.message });
  }
});

app.post('/api/projects/:id/reset', async (req, res) => {
  const projectId = Number(req.params.id);
  const { updatedBy = null } = req.body || {};

  try {
    const project = await getAsync('SELECT id FROM projects WHERE id = ?', [projectId]);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    const timestamp = dayjs().toISOString();
    await runAsync('BEGIN');

    await runAsync(
      "UPDATE project_checklist_items SET status = 'pending', note = NULL, updated_at = ?, updated_by = NULL WHERE project_id = ?",
      [timestamp, projectId]
    );

    await runAsync(
      'UPDATE project_section_notes SET initials = NULL, notes = NULL, updated_at = ? WHERE project_id = ?',
      [timestamp, projectId]
    );

    await runAsync(
      "UPDATE projects SET status = 'in_progress', priority = 'normal', updated_at = ? WHERE id = ?",
      [timestamp, projectId]
    );

    await runAsync(
      'INSERT INTO change_log (project_id, checklist_item_id, change_type, old_value, new_value, changed_by, changed_at) VALUES (?, NULL, ?, ?, ?, ?, ?)',
      [projectId, 'project_reset', null, null, updatedBy, timestamp]
    );

    await runAsync('COMMIT');

    const projectDetail = await fetchProjectDetail(projectId);
    res.json(projectDetail);
  } catch (error) {
    try {
      await runAsync('ROLLBACK');
    } catch (rollbackError) {
      console.error('Rollback failed', rollbackError);
    }
    console.error('Failed to reset project', error);
    res.status(500).json({ error: 'Failed to reset project' });
  }
});

app.get('/api/dockets/check', async (req, res) => {
  const rawValue = (req.query.value || '').trim();
  const projectId = req.query.projectId ? Number(req.query.projectId) : null;
  if (!rawValue) {
    return res.status(400).json({ error: 'Provide a docket number to validate' });
  }

  const normalized = rawValue.toUpperCase();

  try {
    let query = 'SELECT project_id FROM dockets WHERE UPPER(docket_number) = ?';
    const params = [normalized];
    if (projectId) {
      query += ' AND project_id != ?';
      params.push(projectId);
    }
    const existing = await getAsync(query, params);
    res.json({ available: !existing });
  } catch (error) {
    console.error('Failed to verify docket availability', error);
    res.status(500).json({ error: 'Failed to verify docket' });
  }
});

app.delete('/api/projects/:id', async (req, res) => {
  const projectId = Number(req.params.id);

  if (!projectId) {
    return res.status(400).json({ error: 'Invalid project id' });
  }

  try {
    const project = await getAsync('SELECT id, project_number FROM projects WHERE id = ?', [projectId]);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    await runAsync('BEGIN');
    await runAsync('DELETE FROM projects WHERE id = ?', [projectId]);
    await runAsync('COMMIT');

    res.status(204).end();
  } catch (error) {
    try {
      await runAsync('ROLLBACK');
    } catch (rollbackError) {
      console.error('Rollback failed', rollbackError);
    }
    console.error('Failed to delete project', error);
    res.status(500).json({ error: 'Failed to delete project', detail: error.message });
  }
});

app.get('/api/projects/:id/report', async (req, res) => {
  const projectId = Number(req.params.id);

  try {
    const projectDetail = await fetchProjectDetail(projectId);
    if (!projectDetail) {
      return res.status(404).json({ error: 'Project not found' });
    }

    const { project, dockets, sections, progress } = projectDetail;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition', `attachment; filename=project-${project.projectNumber}-checklist.pdf`
    );

    const doc = new PDFDocument({ margin: 50, size: 'A4' });
    doc.pipe(res);

    const logoPath = path.join(__dirname, 'public', 'assets', 'moore-logo.svg');
    if (fs.existsSync(logoPath)) {
      try {
        const logoSvg = fs.readFileSync(logoPath, 'utf8');
        const logoWidth = 160;
        const logoX = (doc.page.width - logoWidth) / 2;
        SVGtoPDF(doc, logoSvg, logoX, doc.y, { assumePt: true, width: logoWidth });
        doc.moveDown(1.5);
      } catch (logoError) {
        console.error('Failed to render logo in report', logoError);
      }
    }

    doc.fontSize(18).text('Project Checklist Report', { align: 'center' });
    doc.moveDown();

    doc.fontSize(12).text(`Project Number: ${project.projectNumber}`);
    if (project.projectTitle) {
      doc.text(`Project Title: ${project.projectTitle}`);
    }
    doc.text(`Status: ${project.status}`);
    doc.text(`Priority: ${project.priority || 'normal'}`);
    doc.text(`Created: ${project.createdAt}`);
    doc.text(`Last Updated: ${project.updatedAt}`);
    if (project.notes) {
      doc.text(`Notes: ${project.notes}`);
    }
    doc.text(`Completion: ${progress.completedSteps}/${progress.totalSteps} (${progress.completionPercent || 0}%)`);
    doc.moveDown();
    doc.text(`Dockets: ${dockets.map((d) => d.docketNumber).join(', ')}`);
    doc.moveDown();

    sections.forEach((section) => {
      doc.fontSize(14).text(`Section: ${section.title}`, { continued: false });
      doc.fontSize(10).text(`Initials: ${section.initials || ''}`);
      if (section.notes) {
        doc.text(`Notes: ${section.notes}`);
      }
      doc.moveDown(0.5);

      section.items.forEach((item, index) => {
        const statusLabel = item.status === 'completed' ? 'Completed' : item.status === 'blocked' ? 'Blocked' : item.status === 'not_applicable' ? 'N/A' : 'Pending';
        doc.fontSize(10).text(`${index + 1}. [${statusLabel}] ${item.description}`);
        if (item.clauseReference) {
          doc.fontSize(9).text(`   Clause: ${item.clauseReference}`);
        }
        if (item.note) {
          doc.fontSize(9).text(`   Note: ${item.note}`);
        }
        doc.moveDown(0.25);
      });

      doc.moveDown();
    });

    doc.end();
  } catch (error) {
    console.error('Failed to generate report', error);
    res.status(500).json({ error: 'Failed to generate report' });
  }
});

app.use((req, res, next) => {
  if (req.path.startsWith('/api')) {
    return res.status(404).json({ error: 'Not found' });
  }
  if (req.method !== 'GET') {
    return res.status(405).end();
  }
  return res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Checklist server running on http://localhost:${PORT}`);
});

async function fetchProjectDetail(projectId) {
  if (!projectId) {
    return null;
  }

  const projectRow = await getAsync('SELECT * FROM projects WHERE id = ?', [projectId]);
  if (!projectRow) {
    return null;
  }

  const dockets = await allAsync(
    'SELECT id, docket_number, is_primary FROM dockets WHERE project_id = ? ORDER BY is_primary DESC, created_at ASC',
    [projectId]
  );

  const sectionRows = await allAsync(
    `SELECT cs.id AS section_id,
            cs.code,
            cs.title,
            cs.initials_label,
            cs.sequence,
            IFNULL(psn.initials, '') AS initials,
            IFNULL(psn.notes, '') AS notes,
            IFNULL(psn.updated_at, '') AS updated_at
     FROM checklist_sections cs
     LEFT JOIN project_section_notes psn
       ON psn.section_id = cs.id AND psn.project_id = ?
     ORDER BY cs.sequence`,
    [projectId]
  );

  const itemRows = await allAsync(
    `SELECT ci.id AS checklist_item_id,
            ci.section_id,
            ci.description,
            ci.clause_reference,
            ci.sequence,
            IFNULL(pci.status, 'pending') AS status,
            IFNULL(pci.note, '') AS note,
            IFNULL(pci.updated_at, '') AS updated_at,
            IFNULL(pci.updated_by, '') AS updated_by
     FROM checklist_items ci
     LEFT JOIN project_checklist_items pci
       ON pci.checklist_item_id = ci.id AND pci.project_id = ?
     ORDER BY ci.section_id, ci.sequence`,
    [projectId]
  );

  const progress = await getAsync(
    `SELECT project_id,
            SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_steps,
            COUNT(*) AS total_steps,
            ROUND(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) * 100.0 / NULLIF(COUNT(*), 0), 2) AS completion_percent,
            MAX(updated_at) AS last_activity
     FROM project_checklist_items
     WHERE project_id = ?`,
    [projectId]
  );

  const sections = sectionRows.map((section) => ({
    id: section.section_id,
    code: section.code,
    title: section.title,
    initialsLabel: section.initials_label,
    initials: section.initials || '',
    notes: section.notes || '',
    updatedAt: section.updated_at || '',
    items: []
  }));

  const sectionMap = new Map(sections.map((section) => [section.id, section]));
  itemRows.forEach((item) => {
    const section = sectionMap.get(item.section_id);
    if (!section) return;
    section.items.push({
      id: item.checklist_item_id,
      description: item.description,
      clauseReference: item.clause_reference,
      sequence: item.sequence,
      status: item.status,
      note: item.note || '',
      updatedAt: item.updated_at,
      updatedBy: item.updated_by || ''
    });
  });

  sections.forEach((section) => {
    section.items.sort((a, b) => a.sequence - b.sequence);
  });

  const lastChange = await getAsync(
    `SELECT change_type, new_value, changed_by, changed_at
     FROM change_log
     WHERE project_id = ?
     ORDER BY changed_at DESC, id DESC
     LIMIT 1`,
    [projectId]
  );

  const lastAction = lastChange
    ? buildLastAction(
        lastChange.change_type,
        lastChange.new_value,
        lastChange.changed_at,
        lastChange.changed_by
      )
    : null;

  return {
    project: {
      id: projectRow.id,
      projectNumber: projectRow.project_number,
      projectTitle: null,
      status: projectRow.status,
      priority: projectRow.priority || 'normal',
      notes: projectRow.notes,
      createdAt: projectRow.created_at,
      updatedAt: projectRow.updated_at,
      lastAction
    },
    dockets: dockets.map((entry) => ({
      id: entry.id,
      docketNumber: entry.docket_number,
      isPrimary: Boolean(entry.is_primary)
    })),
    sections,
    progress: {
      completedSteps: progress ? progress.completed_steps || 0 : 0,
      totalSteps: progress ? progress.total_steps || 0 : 0,
      completionPercent: progress ? progress.completion_percent || 0 : 0,
      lastActivity: progress ? progress.last_activity : null
    }
  };
}


















