const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const dayjs = require('dayjs');

const dbPath = path.join(__dirname, 'data', 'checklist.sqlite3');
const db = new sqlite3.Database(dbPath);

const sections = [
  {
    code: 'CUSTOMER_INTAKE',
    title: 'Customer Intake & Initial Setup',
    initialsLabel: 'Section initials',
    items: [
      { description: 'Label and protect customer property (CADs, specs, drawings).', clause: null },
      { description: 'Save digital files to Project Attachment field; scan hard copies if needed.', clause: null },
      { description: 'Confirm customer requirements.', clause: '8.2' },
      { description: 'Identify statutory/regulatory needs.', clause: '8.2' },
      { description: 'Clarify conflicting inputs.', clause: '8.2' },
      { description: 'Document intake information.', clause: '8.2' }
    ]
  },
  {
    code: 'PROJECT_SELECTION',
    title: 'Project Selection & Review',
    initialsLabel: 'Section initials',
    items: [
      { description: 'Select Project from Structural Design Schedule: Ordered, Hot (Management), or Next in queue.', clause: null },
      { description: 'Review Sales/Customer Description, Employee Notes, and Requirements.', clause: null },
      { description: 'Clarify missing/inaccurate info with Sales/CSR or use "Request More Info".', clause: null },
      { description: 'Pause Project with notes if needed.', clause: null }
    ]
  },
  {
    code: 'DESIGN_PREPARATION',
    title: 'Design Preparation',
    initialsLabel: 'Section initials',
    items: [
      { description: 'Access Artios Library files.', clause: null },
      { description: 'Assign Docket number to ArtiosCAD file.', clause: null },
      { description: 'Review design(s) at suitable stages and record in Project.', clause: null },
      { description: 'Review inputs vs outputs (match to specs/samples).', clause: null },
      { description: 'Indicate top/bottom of box on CAD.', clause: null },
      { description: 'Add registration marks for litho/silkscreen/multi-pass cartons.', clause: null },
      { description: 'Validate feasibility.', clause: '8.3.4' },
      { description: 'Flag deviations for review.', clause: '8.3.4' },
      { description: 'Record findings.', clause: '8.3.4' }
    ]
  },
  {
    code: 'PEER_PRODUCTION_REVIEW',
    title: 'Peer & Production Review',
    initialsLabel: 'Section initials',
    items: [
      { description: 'Review non-standard designs.', clause: '8.3.4' },
      { description: 'Assess production impact.', clause: '8.3.4' },
      { description: 'Document outcomes.', clause: '8.3.4' },
      { description: 'Consult Technical Services or Design Manager if unsure of routing.', clause: null },
      { description: 'Pause Project if design is not feasible; notify Sales.', clause: null },
      { description: 'Create Docket and add routing, trim, sheet sizes, and palletizing info.', clause: null }
    ]
  },
  {
    code: 'VALIDATION',
    title: 'Validation',
    initialsLabel: 'Section initials',
    items: [
      { description: 'Match outputs to inputs.', clause: '8.3.5' },
      { description: 'Confirm suitability for production.', clause: '8.3.5' },
      { description: 'Include acceptance criteria.', clause: '8.3.5' },
      { description: 'Version control files.', clause: '8.3.5' },
      { description: 'Ensure FSC grade selection if required.', clause: null },
      { description: 'Obtain steel die quote if needed; attach quote and log tooling cost.', clause: null }
    ]
  },
  {
    code: 'SALES_CUSTOMER_APPROVAL',
    title: 'Sales & Customer Approval',
    initialsLabel: 'Section initials',
    items: [
      { description: 'Submit design for internal Sales approval.', clause: '8.3.6' },
      { description: 'Document feedback and update design if needed.', clause: null },
      { description: 'Record approval details.', clause: '8.3.6' },
      { description: 'Provide samples/CAD to Sales Rep for verification.', clause: null },
      { description: 'Place Moore ID label on sample (include Project/Docket/CAD/Revision).', clause: null },
      { description: 'Send sample to customer for review.', clause: '8.3.6' },
      { description: 'Track and document customer feedback.', clause: '8.3.7' },
      { description: 'Verify customer approval via signed label, PO, or email reference.', clause: null }
    ]
  },
  {
    code: 'CHANGE_ADAPTATION',
    title: 'Change Adaptation',
    initialsLabel: 'Section initials',
    items: [
      { description: 'Evaluate impact of design changes.', clause: '8.3.6' },
      { description: 'Update design and documentation.', clause: null },
      { description: 'Re-validate and approve changes.', clause: null },
      { description: 'Submit MCN for active item changes.', clause: null },
      { description: 'Record change history.', clause: '10.2' }
    ]
  },
  {
    code: 'DOCUMENTATION_FINALIZATION',
    title: 'Documentation & Finalization',
    initialsLabel: 'Section initials',
    items: [
      { description: 'Maintain review records.', clause: '8.3.7' },
      { description: 'Ensure traceability.', clause: '8.3.7' },
      { description: 'Archive final design.', clause: '8.3.7' },
      { description: 'Log nonconformities.', clause: '10.2' },
      { description: 'Return labeled samples to Sales.', clause: null }
    ]
  }
];
const PROJECT_PROGRESS_VIEW_SQL = `CREATE VIEW IF NOT EXISTS project_progress AS
  SELECT
    p.id AS project_id,
    p.project_number,
    p.status,
    p.priority,
    p.created_at,
    p.updated_at,
    COUNT(ci.id) AS total_steps,
    SUM(CASE WHEN pci.status = 'completed' THEN 1 ELSE 0 END) AS completed_steps,
    ROUND(CAST(SUM(CASE WHEN pci.status = 'completed' THEN 1 ELSE 0 END) AS REAL) / NULLIF(COUNT(ci.id), 0) * 100, 2) AS completion_percent,
    MAX(pci.updated_at) AS last_activity
  FROM projects p
  JOIN project_checklist_items pci ON pci.project_id = p.id
  JOIN checklist_items ci ON ci.id = pci.checklist_item_id
  GROUP BY p.id
`;

function rebuildProjectProgressView(callback = () => {}) {
  db.serialize(() => {
    db.run('DROP VIEW IF EXISTS project_progress', (dropErr) => {
      if (dropErr) {
        console.error('Failed to drop project_progress view', dropErr);
      }

      db.run(PROJECT_PROGRESS_VIEW_SQL, (createErr) => {
        if (createErr) {
          console.error('Failed to create project_progress view', createErr);
        }
        callback(createErr || dropErr);
      });
    });
  });
}

function initializeDatabase() {
  db.serialize(() => {
    db.run('PRAGMA foreign_keys = ON');

    db.run(`CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_number TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'in_progress',
      priority TEXT NOT NULL DEFAULT 'normal',
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`);
    ensureProjectPriorityColumn();
    removeProjectTitleColumn(() => removeCustomerNameColumn(rebuildProjectProgressView));

    db.run(`CREATE TABLE IF NOT EXISTS dockets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      docket_number TEXT NOT NULL UNIQUE,
      is_primary INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS checklist_sections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      initials_label TEXT,
      sequence INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS checklist_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      section_id INTEGER NOT NULL,
      description TEXT NOT NULL,
      clause_reference TEXT,
      sequence INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(section_id, sequence),
      FOREIGN KEY(section_id) REFERENCES checklist_sections(id) ON DELETE CASCADE
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS project_section_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      section_id INTEGER NOT NULL,
      initials TEXT,
      notes TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(project_id, section_id),
      FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY(section_id) REFERENCES checklist_sections(id) ON DELETE CASCADE
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS project_checklist_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      checklist_item_id INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      note TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_by TEXT,
      UNIQUE(project_id, checklist_item_id),
      FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY(checklist_item_id) REFERENCES checklist_items(id) ON DELETE CASCADE
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS change_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      checklist_item_id INTEGER,
      change_type TEXT NOT NULL,
      old_value TEXT,
      new_value TEXT,
      changed_by TEXT,
      changed_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY(checklist_item_id) REFERENCES checklist_items(id) ON DELETE SET NULL
    )`);

  });

  seedSections();
}

function ensureProjectPriorityColumn() {
  db.all("PRAGMA table_info(projects)", (err, columns) => {
    if (err) {
      console.error('Failed to inspect projects table', err);
      return;
    }

    const columnList = Array.isArray(columns) ? columns : [];
    const hasPriority = columnList.some((column) => column.name === 'priority');

    if (!hasPriority) {
      db.run(
        "ALTER TABLE projects ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal'",
        (alterErr) => {
          if (alterErr) {
            console.error('Failed to add priority column to projects table', alterErr);
          }
        }
      );
    }
  });
}

function removeProjectTitleColumn(callback = () => {}) {
  db.all("PRAGMA table_info(projects)", (err, columns) => {
    if (err) {
      console.error('Failed to inspect projects table', err);
      callback();
      return;
    }

    const columnList = Array.isArray(columns) ? columns : [];
    const hasProjectTitle = columnList.some((column) => column.name === 'project_title');
    if (!hasProjectTitle) {
      callback();
      return;
    }

    rebuildProjectsTable(columnList, callback);
  });
}

function removeCustomerNameColumn(callback = () => {}) {
  db.all("PRAGMA table_info(projects)", (err, columns) => {
    if (err) {
      console.error('Failed to inspect projects table', err);
      callback();
      return;
    }

    const columnList = Array.isArray(columns) ? columns : [];
    const hasCustomerName = columnList.some((column) => column.name === 'customer_name');
    if (!hasCustomerName) {
      callback();
      return;
    }

    rebuildProjectsTable(columnList, callback);
  });
}

function rebuildProjectsTable(columnList, callback = () => {}) {
  const hasProjectTitle = columnList.some((column) => column.name === 'project_title');
  const hasCustomerName = columnList.some((column) => column.name === 'customer_name');

  const notesSelect = hasCustomerName
    ? `CASE
         WHEN customer_name IS NULL OR TRIM(customer_name) = '' THEN notes
         WHEN notes IS NULL OR TRIM(notes) = '' THEN customer_name
         ELSE notes || CHAR(10) || 'Customer: ' || customer_name
       END`
    : 'notes';

  db.serialize(() => {
    db.run('DROP VIEW IF EXISTS project_progress', (dropErr) => {
      if (dropErr) {
        console.error('Failed to drop project_progress view before rebuilding projects table', dropErr);
      }

      db.exec(
        `BEGIN TRANSACTION;
         ${hasProjectTitle ? "DELETE FROM projects WHERE project_title IS NOT NULL AND TRIM(project_title) != '';" : ''}
         DROP TABLE IF EXISTS projects_new;
         CREATE TABLE projects_new (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           project_number TEXT NOT NULL UNIQUE,
           status TEXT NOT NULL DEFAULT 'in_progress',
           priority TEXT NOT NULL DEFAULT 'normal',
           notes TEXT,
           created_at TEXT NOT NULL DEFAULT (datetime('now')),
           updated_at TEXT NOT NULL DEFAULT (datetime('now'))
         );
         INSERT INTO projects_new (id, project_number, status, priority, notes, created_at, updated_at)
           SELECT id, project_number, status, priority, ${notesSelect}, created_at, updated_at
           FROM projects;
         DROP TABLE projects;
         ALTER TABLE projects_new RENAME TO projects;
         UPDATE sqlite_sequence SET seq = (SELECT MAX(id) FROM projects) WHERE name = 'projects';
         COMMIT;`,
        (execErr) => {
          if (execErr) {
            console.error('Failed to rebuild projects table with normalized schema', execErr);
            db.exec('ROLLBACK');
          }

          callback();
        }
      );
    });
  });
}
function seedSections() {
  db.serialize(() => {
    sections.forEach((section, sectionIndex) => {
      db.get('SELECT id FROM checklist_sections WHERE code = ?', [section.code], (err, row) => {
        if (err) {
          console.error('Failed to lookup section', section.code, err);
          return;
        }

        const insertItems = (sectionId) => {
          section.items.forEach((item, itemIndex) => {
            const sequence = itemIndex + 1;
            db.get(
              'SELECT id FROM checklist_items WHERE section_id = ? AND sequence = ?',
              [sectionId, sequence],
              (itemErr, itemRow) => {
                if (itemErr) {
                  console.error('Failed to lookup checklist item', item.description, itemErr);
                  return;
                }

                if (!itemRow) {
                  db.run(
                    'INSERT INTO checklist_items (section_id, description, clause_reference, sequence) VALUES (?, ?, ?, ?)',
                    [sectionId, item.description, item.clause, sequence]
                  );
                }
              }
            );
          });
        };

        if (row) {
          insertItems(row.id);
        } else {
          db.run(
            'INSERT INTO checklist_sections (code, title, initials_label, sequence) VALUES (?, ?, ?, ?)',
            [section.code, section.title, section.initialsLabel, sectionIndex + 1],
            function (insertErr) {
              if (insertErr) {
                console.error('Failed to insert section', section.code, insertErr);
                return;
              }
              insertItems(this.lastID);
            }
          );
        }
      });
    });
  });
}

function touchProject(projectId) {
  db.run('UPDATE projects SET updated_at = ? WHERE id = ?', [dayjs().toISOString(), projectId]);
}

module.exports = {
  db,
  initializeDatabase,
  touchProject
};












