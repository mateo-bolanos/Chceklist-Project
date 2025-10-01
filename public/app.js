const statusOptions = [
  { value: 'in_progress', label: 'In Progress' },
  { value: 'on_hold', label: 'On Hold' },
  { value: 'completed', label: 'Completed' },
  { value: 'archived', label: 'Archived' }
];
const elements = {
  projectSearch: document.getElementById('projectSearch'),
  searchButton: document.getElementById('searchButton'),
  projectsTableBody: document.getElementById('projectsTableBody'),
  projectsFeedback: document.getElementById('projectsFeedback'),
  newProjectForm: document.getElementById('newProjectForm'),
  docketInputs: document.getElementById('docketInputs'),
  docketErrors: document.getElementById('docketErrors'),
  projectPriorityInput: document.getElementById('projectPriority'),
  resetProjectForm: document.getElementById('resetProjectForm'),
  checklistPanel: document.getElementById('checklistPanel'),
  emptyChecklistState: document.getElementById('emptyChecklistState'),
  checklistWrapper: document.getElementById('checklistWrapper'),
  checklistProjectTitle: document.getElementById('checklistProjectTitle'),
  checklistProjectMeta: document.getElementById('checklistProjectMeta'),
  progressSummary: document.getElementById('progressSummary'),
  checklistContainer: document.getElementById('checklistContainer'),
  unsavedIndicator: document.getElementById('unsavedIndicator'),
  downloadPdfButton: document.getElementById('downloadPdfButton'),
  deleteProjectButton: document.getElementById('deleteProjectButton'),
  resetChecklistButton: document.getElementById('resetChecklistButton'),
  saveChecklistButton: document.getElementById('saveChecklistButton'),
  checklistFeedback: document.getElementById('checklistFeedback')
};


const priorityOptions = [
  { value: 'normal', label: 'Normal' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' }
];
const defaultPriority = 'normal';
const allowedPriorityValues = new Set(priorityOptions.map((option) => option.value));
const state = {
  projects: [],
  searchTerm: '',
  selectedProject: null,
  sectionById: new Map(),
  itemById: new Map(),
  collapsedSections: new Set(),
  pending: {
    items: new Map(),
    sections: new Map(),
    projectStatus: null,
    projectPriority: null
  }
};

const docketAvailabilityCache = new Map();

init();

function init() {
  bindEvents();
  elements.projectPriorityInput.value = defaultPriority;
  resetDocketInputs();
  loadProjects();
}

function bindEvents() {
  elements.searchButton.addEventListener('click', handleSearch);
  elements.projectSearch.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleSearch();
    }
  });

  elements.newProjectForm.addEventListener('submit', handleCreateProject);
  elements.resetProjectForm.addEventListener('click', () => {
    elements.newProjectForm.reset();
    resetDocketInputs();
    clearFieldErrors();
  });

  elements.saveChecklistButton.addEventListener('click', handleSaveChecklist);
  elements.resetChecklistButton.addEventListener('click', handleResetChecklist);
  elements.downloadPdfButton.addEventListener('click', () => {
    if (!state.selectedProject) return;
    window.open(`/api/projects/${state.selectedProject.project.id}/report`, '_blank');
  });

  window.addEventListener('beforeunload', (event) => {
    if (hasUnsavedChanges()) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
}

function resetDocketInputs() {
  elements.docketInputs.innerHTML = '';
  addDocketInput({ placeholder: 'Primary docket number' });
  ensureDocketInputStructure();
  docketAvailabilityCache.clear();
  elements.docketErrors.textContent = '';
}

function addDocketInput({ value = '', placeholder = 'Add another docket', isPlaceholder = false } = {}) {
  const input = document.createElement('input');
  input.type = 'text';
  input.autocomplete = 'off';
  input.value = value;
  input.placeholder = placeholder;
  input.classList.add('docket-entry');
  if (isPlaceholder && !value) {
    input.classList.add('placeholder-input');
  }

  input.addEventListener('input', (event) => {
    event.target.value = event.target.value.toUpperCase();
    event.target.classList.remove('invalid');
    ensureDocketInputStructure();
    runClientDocketValidation();
  });

  input.addEventListener('focus', (event) => {
    event.target.classList.remove('placeholder-input');
  });

  input.addEventListener('blur', (event) => {
    event.target.value = event.target.value.toUpperCase();
    ensureDocketInputStructure();
    runClientDocketValidation();
    verifyDocketAvailability(event.target);
  });

  elements.docketInputs.appendChild(input);
  return input;
}

function ensureDocketInputStructure() {
  const inputs = Array.from(elements.docketInputs.querySelectorAll('input'));
  if (!inputs.length) {
    addDocketInput({ placeholder: 'Primary docket number' });
    return ensureDocketInputStructure();
  }

  inputs.forEach((input, index) => {
    const trimmed = input.value.trim();
    if (index === 0) {
      input.placeholder = 'Primary docket number';
      input.classList.remove('placeholder-input');
    } else if (index === inputs.length - 1) {
      if (!trimmed) {
        input.placeholder = elements.docketInputs.dataset.placeholder || 'Add another docket';
        input.classList.add('placeholder-input');
      } else {
        input.classList.remove('placeholder-input');
      }
    } else if (!trimmed) {
      elements.docketInputs.removeChild(input);
    }
  });

  const lastInput = elements.docketInputs.lastElementChild;
  if (lastInput && lastInput.value.trim()) {
    addDocketInput({ isPlaceholder: true });
  }
}

function clearFieldErrors() {
  elements.docketErrors.textContent = '';
  elements.docketInputs.querySelectorAll('input').forEach((input) => input.classList.remove('invalid'));
  setProjectsFeedback('');
}

async function loadProjects() {
  setProjectsFeedback('Loading projects...');
  try {
    const query = state.searchTerm ? `?search=${encodeURIComponent(state.searchTerm)}` : '';
    const response = await fetch(`/api/projects${query}`);
    if (!response.ok) {
      throw new Error('Failed to fetch projects');
    }
    const data = await response.json();
    state.projects = data.projects || [];
    renderProjects();
    setProjectsFeedback(state.projects.length ? '' : 'Create a project to get started.');
  } catch (error) {
    console.error(error);
    setProjectsFeedback('Unable to load projects. Please try again.');
  }
}

function renderProjects() {
  const tbody = elements.projectsTableBody;
  tbody.innerHTML = '';

  if (!state.projects.length) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 6;
    cell.className = 'empty';
    cell.textContent = 'No projects yet';
    row.appendChild(cell);
    tbody.appendChild(row);
    return;
  }

  const selectedId = state.selectedProject ? state.selectedProject.project.id : null;

  state.projects.forEach((project) => {
    const row = document.createElement('tr');
    row.dataset.projectId = project.id;
    if (project.id === selectedId) {
      row.classList.add('active');
    }

    row.innerHTML = `
      <td>${escapeHtml(project.projectNumber)}</td>
      <td></td>
      <td>${formatStatus(project.status)}</td>
      <td>${formatCompletion(project)}</td>
      <td>${formatDate(project.updatedAt)}</td>
    `;

    row.addEventListener('click', () => openProject(project.id));
    tbody.appendChild(row);
  });
}

function setProjectsFeedback(message) {
  elements.projectsFeedback.textContent = message;
  elements.projectsFeedback.style.color = message ? 'var(--text-secondary)' : 'inherit';
}

function formatStatus(value) {
  if (!value) return '—';
  return value
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function formatPriority(value) {
  const normalized = (value || defaultPriority).toString().toLowerCase().replace(/_/g, ' ');
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}
function formatCompletion(project) {
  if (!project.totalSteps) return '0%';
  const percent = project.completionPercent || 0;
  return `${percent.toFixed(0)}% (${project.completedSteps}/${project.totalSteps})`;
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

function normalizePriority(value) {
  const normalized = String(value || defaultPriority).toLowerCase();
  return allowedPriorityValues.has(normalized) ? normalized : defaultPriority;
}
function handleSearch() {
  state.searchTerm = elements.projectSearch.value.trim();
  loadProjects();
}

function getDocketValues() {
  return Array.from(elements.docketInputs.querySelectorAll('input'))
    .map((input) => input.value.trim())
    .filter(Boolean)
    .map((value) => value.toUpperCase());
}

function runClientDocketValidation(force = false) {
  clearFieldErrors();

  const inputs = Array.from(elements.docketInputs.querySelectorAll('input'));
  const values = getDocketValues();
  const messages = [];

  if (!values.length) {
    messages.push('Enter at least one docket number.');
  }

  const seen = new Set();
  const duplicates = new Set();
  values.forEach((value) => {
    if (seen.has(value)) {
      duplicates.add(value);
    }
    seen.add(value);
  });

  if (duplicates.size) {
    messages.push('Docket numbers must be unique within the project.');
  }

  inputs.forEach((input) => {
    const normalized = input.value.trim().toUpperCase();
    if (!normalized && input !== inputs[inputs.length - 1]) {
      input.classList.add('invalid');
    }
    if (duplicates.has(normalized)) {
      input.classList.add('invalid');
    }
  });

  if (messages.length) {
    elements.docketErrors.innerHTML = messages.map((msg) => `<span>${msg}</span>`).join('<br>');
  }
}

async function verifyDocketAvailability(input) {
  const value = input.value.trim().toUpperCase();
  if (!value) return;
  if (state.selectedProject) return; // only check uniqueness for new projects here

  try {
    const available = await checkDocketAvailability(value);
    if (!available) {
      input.classList.add('invalid');
      elements.docketErrors.textContent = `Docket ${value} is already assigned to another project.`;
    }
  } catch (error) {
    console.error('Docket check failed', error);
  }
}

async function checkDocketAvailability(docketNumber) {
  const normalized = docketNumber.toUpperCase();
  if (docketAvailabilityCache.has(normalized)) {
    return docketAvailabilityCache.get(normalized);
  }

  const params = new URLSearchParams({ value: normalized });
  const response = await fetch(`/api/dockets/check?${params.toString()}`);
  if (!response.ok) {
    throw new Error('Failed to validate docket');
  }

  const data = await response.json();
  docketAvailabilityCache.set(normalized, data.available);
  return data.available;
}

async function handleCreateProject(event) {
  event.preventDefault();
  clearFieldErrors();

  const formData = new FormData(elements.newProjectForm);
  const projectNumber = (formData.get('projectNumber') || '').trim();
  const projectTitle = (formData.get('projectTitle') || '').trim();
  const customerName = (formData.get('customerName') || '').trim();
  const projectPriority = normalizePriority(formData.get('projectPriority'));
  const docketValues = getDocketValues();

  if (!projectNumber) {
    setProjectsFeedback('Project number is required.');
    return;
  }

  if (!docketValues.length) {
    runClientDocketValidation(true);
    return;
  }

  const duplicates = new Set();
  const seen = new Set();
  docketValues.forEach((value) => {
    if (seen.has(value)) {
      duplicates.add(value);
    }
    seen.add(value);
  });

  if (duplicates.size) {
    runClientDocketValidation(true);
    return;
  }

  try {
    elements.newProjectForm.classList.add('is-busy');
    setProjectsFeedback('Creating project...');

    const availabilityResults = await Promise.all(
      docketValues.map((value) => checkDocketAvailability(value))
    );

    const unavailable = docketValues.filter((value, index) => !availabilityResults[index]);
    if (unavailable.length) {
      elements.docketErrors.textContent = `Dockets already in use: ${unavailable.join(', ')}`;
      elements.docketInputs.querySelectorAll('input').forEach((input) => {
        if (unavailable.includes(input.value.trim().toUpperCase())) {
          input.classList.add('invalid');
        }
      });
      setProjectsFeedback('Resolve docket conflicts before creating the project.');
      elements.newProjectForm.classList.remove('is-busy');
      return;
    }

    const payload = {
      projectNumber,
      projectTitle: projectTitle || null,
      customerName: customerName || null,
      priority: projectPriority,
      dockets: docketValues
    };

    const response = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({ error: 'Failed to create project' }));
      const message = data && data.error ? data.error : 'Failed to create project';
      setProjectsFeedback(message);
      if (data && Array.isArray(data.conflicts)) {
        elements.docketErrors.textContent = `Conflicts: ${data.conflicts.join(', ')}`;
      }
      elements.newProjectForm.classList.remove('is-busy');
      return;
    }

    const detail = await response.json();
    setProjectsFeedback('Project created successfully.');
    elements.newProjectForm.reset();
    elements.projectPriorityInput.value = defaultPriority;
    resetDocketInputs();
    await loadProjects();
    openProject(detail.project.id, detail);
  } catch (error) {
    console.error('Create project failed', error);
    setProjectsFeedback('Unexpected error creating project.');
  } finally {
    elements.newProjectForm.classList.remove('is-busy');
  }
}

async function openProject(projectId, prefetchedDetail = null) {
  try {
    if (!prefetchedDetail) {
      const response = await fetch(`/api/projects/${projectId}`);
      if (!response.ok) {
        throw new Error('Failed to load project');
      }
      prefetchedDetail = await response.json();
    }

    setSelectedProject(prefetchedDetail);
    renderProjects();
    renderChecklist();
  } catch (error) {
    console.error(error);
    showChecklistFeedback('Unable to load project checklist.');
  }
}

function setSelectedProject(detail) {
  const previousProjectId = state.selectedProject ? state.selectedProject.project.id : null;
  const preservedCollapsed = previousProjectId === detail.project.id ? new Set(state.collapsedSections) : new Set();

  state.selectedProject = detail;
  state.sectionById = new Map();
  state.itemById = new Map();
  state.collapsedSections = new Set();

  detail.sections.forEach((section) => {
    state.sectionById.set(section.id, section);
    section.items.forEach((item) => {
      state.itemById.set(item.id, item);
    });

    if (preservedCollapsed.has(section.id)) {
      state.collapsedSections.add(section.id);
    }
  });

  resetPendingChanges();
}
function renderChecklist() {
  if (!state.selectedProject) {
    elements.checklistPanel.classList.add('is-empty');
    elements.checklistWrapper.classList.add('hidden');
    elements.emptyChecklistState.style.display = 'grid';
    return;
  }

  const { project, dockets, progress } = state.selectedProject;
  elements.checklistPanel.classList.remove('is-empty');
  elements.emptyChecklistState.style.display = 'none';
  elements.checklistWrapper.classList.remove('hidden');

    const titleSuffix = project.projectTitle ? ` - ${project.projectTitle}` : '';
    title.textContent = section.title;

  const metaParts = [];
  metaParts.push(project.customerName ? project.customerName : 'Customer TBD');
  metaParts.push(`Priority ${formatPriority(project.priority)}`);
  metaParts.push(`Created ${formatDate(project.createdAt)}`);
  elements.checklistProjectMeta.textContent = metaParts.join(' | ');

  elements.downloadPdfButton.disabled = false;
  elements.resetChecklistButton.disabled = false;
  elements.deleteProjectButton.disabled = false;
  elements.saveChecklistButton.disabled = false;
renderProgressSummary();
  renderChecklistSections();
  updateUnsavedIndicator();
  showChecklistFeedback('');
}

function renderProgressSummary() {
  const { project, dockets, progress } = state.selectedProject;
  const container = elements.progressSummary;
  container.innerHTML = '';

  const completionChip = createChip(`Completion: ${progress.completionPercent || 0}% (${progress.completedSteps}/${progress.totalSteps})`, 'primary');
  container.appendChild(completionChip);

  const currentStatus = state.pending.projectStatus || project.status;
  const statusChip = document.createElement('div');
  statusChip.className = 'chip';
  const statusLabel = document.createElement('span');
  statusLabel.textContent = 'Status: ';
  const statusSelect = document.createElement('select');
  statusSelect.id = 'projectStatusSelect';

  statusOptions.forEach((option) => {
    const opt = document.createElement('option');
    opt.value = option.value;
    opt.textContent = option.label;
    if (option.value === currentStatus) {
      opt.selected = true;
    }
    statusSelect.appendChild(opt);
  });

  statusSelect.addEventListener('change', () => handleProjectStatusChange(statusSelect.value));

  statusChip.appendChild(statusLabel);
  statusChip.appendChild(statusSelect);
  container.appendChild(statusChip);

  const currentPriority = normalizePriority(state.pending.projectPriority || project.priority || defaultPriority);
  const priorityChip = document.createElement('div');
  priorityChip.className = `chip priority priority-${currentPriority}`;
  const priorityLabel = document.createElement('span');
  priorityLabel.textContent = 'Priority: ';
  const prioritySelect = document.createElement('select');
  prioritySelect.id = 'projectPrioritySelect';

  priorityOptions.forEach((option) => {
    const opt = document.createElement('option');
    opt.value = option.value;
    opt.textContent = option.label;
    if (option.value === currentPriority) {
      opt.selected = true;
    }
    prioritySelect.appendChild(opt);
  });

  prioritySelect.addEventListener('change', () => handleProjectPriorityChange(prioritySelect.value));

  priorityChip.appendChild(priorityLabel);
  priorityChip.appendChild(prioritySelect);
  container.appendChild(priorityChip);
  const docketChip = createChip(`Dockets: ${dockets.map((entry) => entry.docketNumber).join(', ')}`);
  container.appendChild(docketChip);

  if (progress.lastActivity) {
    container.appendChild(createChip(`Last activity: ${formatDate(progress.lastActivity)}`));
  }

  container.appendChild(createChip(`Updated: ${formatDate(project.updatedAt)}`));
}

function createChip(text, variant) {
  const chip = document.createElement('div');
  chip.className = variant ? `chip ${variant}` : 'chip';
  chip.textContent = text;
  return chip;
}

function renderChecklistSections() {
  const container = elements.checklistContainer;
  container.innerHTML = '';

  state.selectedProject.sections.forEach((section) => {
    const sectionEl = document.createElement('section');
    sectionEl.className = 'checklist-section';

    const isCollapsed = state.collapsedSections.has(section.id);
    if (isCollapsed) {
      sectionEl.classList.add('is-collapsed');
    }

    const header = document.createElement('header');
    const title = document.createElement('h3');
    title.textContent = section.title;

    const controls = document.createElement('div');
    controls.className = 'section-controls';
    const toggleButton = document.createElement('button');
    toggleButton.type = 'button';
    toggleButton.className = 'section-toggle';
    toggleButton.textContent = isCollapsed ? 'Expand' : 'Collapse';
    toggleButton.setAttribute('aria-expanded', String(!isCollapsed));

    const bodyId = `section-body-${section.id}`;
    toggleButton.setAttribute('aria-controls', bodyId);

    toggleButton.addEventListener('click', () => {
      const currentlyCollapsed = state.collapsedSections.has(section.id);
      if (currentlyCollapsed) {
        state.collapsedSections.delete(section.id);
        sectionEl.classList.remove('is-collapsed');
        toggleButton.textContent = 'Collapse';
        toggleButton.setAttribute('aria-expanded', 'true');
      } else {
        state.collapsedSections.add(section.id);
        sectionEl.classList.add('is-collapsed');
        toggleButton.textContent = 'Expand';
        toggleButton.setAttribute('aria-expanded', 'false');
      }
    });

    controls.appendChild(toggleButton);
    header.appendChild(title);
    header.appendChild(controls);
    sectionEl.appendChild(header);

    const sectionBody = document.createElement('div');
    sectionBody.className = 'section-body';
    sectionBody.id = bodyId;

    const sectionMeta = document.createElement('div');
    sectionMeta.className = 'section-meta';

    const initialsWrapper = document.createElement('div');
    initialsWrapper.className = 'section-initials';
    const initialsLabel = document.createElement('label');
    initialsLabel.htmlFor = `section-${section.id}-initials`;
    initialsLabel.textContent = section.initialsLabel || 'Initials';
    const initialsInput = document.createElement('input');
    initialsInput.id = `section-${section.id}-initials`;
    initialsInput.type = 'text';
    initialsInput.maxLength = 4;
    initialsInput.value = section.initials || '';
    initialsInput.addEventListener('input', (event) => {
      event.target.value = event.target.value.toUpperCase();
      applySectionChange(section.id, { initials: event.target.value });
    });
    initialsWrapper.appendChild(initialsLabel);
    initialsWrapper.appendChild(initialsInput);

    const notesWrapper = document.createElement('div');
    notesWrapper.className = 'section-notes';
    const notesLabel = document.createElement('label');
    notesLabel.htmlFor = `section-${section.id}-notes`;
    notesLabel.textContent = 'Notes';
    const notesArea = document.createElement('textarea');
    notesArea.id = `section-${section.id}-notes`;
    notesArea.placeholder = 'Section notes (optional)';
    notesArea.value = section.notes || '';
    notesArea.addEventListener('input', (event) => {
      applySectionChange(section.id, { notes: event.target.value });
    });
    notesWrapper.appendChild(notesLabel);
    notesWrapper.appendChild(notesArea);

    sectionMeta.appendChild(initialsWrapper);
    sectionMeta.appendChild(notesWrapper);
    sectionBody.appendChild(sectionMeta);

    const list = document.createElement('ul');
    list.className = 'checklist-items';

    section.items.forEach((item) => {
      const listItem = document.createElement('li');
      listItem.className = 'checklist-item';
      listItem.dataset.itemId = item.id;

      const main = document.createElement('main');
      const label = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = getItemStatus(item.id) === 'completed';
      listItem.classList.toggle('is-completed', checkbox.checked);

      checkbox.addEventListener('change', () => {
        const status = checkbox.checked ? 'completed' : 'pending';
        listItem.classList.toggle('is-completed', checkbox.checked);
        applyItemChange(item.id, { status });
      });

      const description = document.createElement('span');
      description.textContent = item.description;

      label.appendChild(checkbox);
      label.appendChild(description);
      main.appendChild(label);

      const noteContainer = document.createElement('div');
      noteContainer.className = 'item-note';
      const textarea = document.createElement('textarea');
      textarea.placeholder = 'Add note (optional)';
      textarea.value = item.note || '';
      textarea.addEventListener('input', (event) => {
        applyItemChange(item.id, { note: event.target.value });
      });
      noteContainer.appendChild(textarea);
      main.appendChild(noteContainer);

      listItem.appendChild(main);

      if (item.clauseReference) {
        const clause = document.createElement('span');
        clause.className = 'clause-tag';
        clause.textContent = `Clause ${item.clauseReference}`;
        listItem.appendChild(clause);
      }

      list.appendChild(listItem);
    });

    sectionBody.appendChild(list);
    sectionEl.appendChild(sectionBody);
    container.appendChild(sectionEl);
  });
}
function getItemStatus(itemId) {
  if (state.pending.items.has(itemId)) {
    return state.pending.items.get(itemId).status;
  }
  const base = state.itemById.get(itemId);
  return base ? base.status : 'pending';
}

function applyItemChange(itemId, updates) {
  const base = state.itemById.get(itemId);
  if (!base) return;

  const current = state.pending.items.get(itemId) || {
    status: base.status,
    note: base.note
  };

  const nextStatus = updates.status !== undefined ? updates.status : current.status;
  const nextNote = updates.note !== undefined ? updates.note : current.note;

  if (nextStatus === base.status && normalizeText(nextNote) === normalizeText(base.note)) {
    state.pending.items.delete(itemId);
  } else {
    state.pending.items.set(itemId, {
      status: nextStatus,
      note: nextNote
    });
  }

  updateUnsavedIndicator();
}

function applySectionChange(sectionId, updates) {
  const base = state.sectionById.get(sectionId);
  if (!base) return;

  const current = state.pending.sections.get(sectionId) || {
    initials: base.initials || '',
    notes: base.notes || ''
  };

  const nextInitials = updates.initials !== undefined ? updates.initials : current.initials;
  const nextNotes = updates.notes !== undefined ? updates.notes : current.notes;

  if (normalizeText(nextInitials) === normalizeText(base.initials) && normalizeText(nextNotes) === normalizeText(base.notes)) {
    state.pending.sections.delete(sectionId);
  } else {
    state.pending.sections.set(sectionId, {
      initials: nextInitials,
      notes: nextNotes
    });
  }

  updateUnsavedIndicator();
}

function handleProjectStatusChange(value) {
  const baseStatus = state.selectedProject.project.status;
  if (value === baseStatus) {
    state.pending.projectStatus = null;
  } else {
    state.pending.projectStatus = value;
  }
  updateUnsavedIndicator();
}

function handleProjectPriorityChange(value) {
  const normalized = normalizePriority(value);
  const basePriority = state.selectedProject.project.priority || defaultPriority;
  if (normalized === basePriority) {
    state.pending.projectPriority = null;
  } else {
    state.pending.projectPriority = normalized;
  }
  updateUnsavedIndicator();
}

function normalizeText(value) {
  if (!value) return '';
  return value.trim();
}

function hasUnsavedChanges() {
  return (
    state.pending.items.size > 0 ||
    state.pending.sections.size > 0 ||
    Boolean(state.pending.projectStatus || state.pending.projectPriority)
  );
}

function updateUnsavedIndicator() {
  const hasChanges = hasUnsavedChanges();
  elements.unsavedIndicator.classList.toggle('hidden', !hasChanges);
}

function resetPendingChanges() {
  state.pending = {
    items: new Map(),
    sections: new Map(),
    projectStatus: null,
    projectPriority: null
  };
  updateUnsavedIndicator();
}
async function handleSaveChecklist() {
  if (!state.selectedProject) return;
  if (!hasUnsavedChanges()) {
    showChecklistFeedback('No changes to save.');
    return;
  }

  const projectId = state.selectedProject.project.id;
  const payload = {
    items: Array.from(state.pending.items.entries()).map(([id, value]) => ({
      checklistItemId: Number(id),
      status: value.status,
      note: value.note
    })),
    sections: Array.from(state.pending.sections.entries()).map(([id, value]) => ({
      sectionId: Number(id),
      initials: value.initials,
      notes: value.notes
    })),
    projectStatus: state.pending.projectStatus
  };

  elements.saveChecklistButton.disabled = true;
  showChecklistFeedback('Saving changes...');

  try {
    const response = await fetch(`/api/projects/${projectId}/checklist`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      throw new Error('Failed to save checklist');
    }

    const detail = await response.json();
    setSelectedProject(detail);
    renderProjects();
    renderChecklist();
    await loadProjects();
    showChecklistFeedback('Checklist updated successfully.');
  } catch (error) {
    console.error('Save checklist failed', error);
    showChecklistFeedback('Unable to save checklist. Please try again.');
  } finally {
    elements.saveChecklistButton.disabled = false;
  }
}

async function handleResetChecklist() {
  if (!state.selectedProject) return;
  const confirmed = window.confirm('Are you sure you want to reset this checklist? All progress will be cleared.');
  if (!confirmed) return;

  const projectId = state.selectedProject.project.id;
  elements.resetChecklistButton.disabled = true;
  showChecklistFeedback('Resetting checklist...');

  try {
    const response = await fetch(`/api/projects/${projectId}/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });

    if (!response.ok) {
      throw new Error('Failed to reset checklist');
    }

    const detail = await response.json();
    setSelectedProject(detail);
    renderProjects();
    renderChecklist();
    await loadProjects();
    showChecklistFeedback('Checklist has been reset.');
  } catch (error) {
    console.error('Reset checklist failed', error);
    showChecklistFeedback('Unable to reset checklist.');
  } finally {
    elements.resetChecklistButton.disabled = false;
  }
}

async function handleDeleteProject() {
  if (!state.selectedProject) return;
  const confirmed = window.confirm('Delete this project and all related data?');
  if (!confirmed) return;

  const projectId = state.selectedProject.project.id;
  elements.deleteProjectButton.disabled = true;
  elements.resetChecklistButton.disabled = true;
  elements.downloadPdfButton.disabled = true;
  elements.saveChecklistButton.disabled = true;
  showChecklistFeedback('Deleting project...');

  try {
    const response = await fetch(`/api/projects/${projectId}`, { method: 'DELETE' });
    if (!response.ok && response.status !== 204) {
      throw new Error('Failed to delete project');
    }

    state.selectedProject = null;
    resetPendingChanges();
    await loadProjects();
    renderChecklist();
    setProjectsFeedback('Project deleted.');
  } catch (error) {
    console.error('Delete project failed', error);
    showChecklistFeedback('Unable to delete project.');
  } finally {
    const disabledState = !state.selectedProject;
    elements.deleteProjectButton.disabled = disabledState;
    elements.resetChecklistButton.disabled = disabledState;
    elements.downloadPdfButton.disabled = disabledState;
    elements.saveChecklistButton.disabled = disabledState;
  }
}
function showChecklistFeedback(message) {
  elements.checklistFeedback.textContent = message;
}

function escapeHtml(value) {
  if (value == null) return '';
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}




































