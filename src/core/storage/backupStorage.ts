import JSZip from 'jszip';
import { HistoryEntry, SavedMapping } from '../types';
import { DocOsSettings, settingsStorage } from './settingsStorage';
import { historyStorage } from './historyStorage';
import { mappingStorage } from './mappingStorage';
import { localArchiveStorage, StoredHistoryArtifact, StoredTemplate } from './localArchiveStorage';

export interface BackupSelection { models: boolean; documents: boolean; mappings: boolean; history: boolean; settings: boolean }
interface BackupFileReference { path: string }
interface BackupManifest {
  format: 'docos-local-backup';
  version: 1;
  createdAt: string;
  selection: BackupSelection;
  mappings: SavedMapping[];
  history: HistoryEntry[];
  settings: DocOsSettings | null;
  templates: Array<Omit<StoredTemplate, 'original'> & BackupFileReference>;
  artifacts: Array<Omit<StoredHistoryArtifact, 'blob'> & BackupFileReference>;
}
export interface RestoredBackup {
  manifest: BackupManifest;
  templates: Array<{ metadata: Omit<StoredTemplate, 'original'>; original: Blob }>;
  artifacts: Array<{ metadata: Omit<StoredHistoryArtifact, 'blob'>; blob: Blob }>;
}

function isObject(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value); }
function safePath(path: unknown, prefix: string): path is string { return typeof path === 'string' && path.startsWith(prefix) && !path.includes('..') && !path.startsWith('/'); }
function validTemplateReference(value: unknown): value is BackupManifest['templates'][number] {
  if (!isObject(value)) return false;
  return typeof value.id === 'string' && typeof value.name === 'string' && typeof value.originalFileName === 'string'
    && typeof value.mimeType === 'string' && typeof value.size === 'number' && value.size >= 0
    && typeof value.createdAt === 'string' && typeof value.updatedAt === 'string'
    && (value.mappingId === undefined || typeof value.mappingId === 'string') && safePath(value.path, 'files/models/');
}
function validArtifactReference(value: unknown): value is BackupManifest['artifacts'][number] {
  if (!isObject(value)) return false;
  return typeof value.id === 'string' && typeof value.historyId === 'string'
    && (value.kind === 'document' || value.kind === 'batch_zip' || value.kind === 'audit_report')
    && typeof value.fileName === 'string' && typeof value.mimeType === 'string'
    && typeof value.size === 'number' && value.size >= 0 && typeof value.createdAt === 'string'
    && (value.auditReportText === undefined || typeof value.auditReportText === 'string')
    && safePath(value.path, 'files/documents/');
}

export async function createLocalBackup(selection: BackupSelection): Promise<Blob> {
  const zip = new JSZip();
  const templates = selection.models ? await localArchiveStorage.listTemplates() : [];
  const artifacts = selection.documents ? await localArchiveStorage.listHistoryArtifacts() : [];
  const history = selection.history || selection.documents ? historyStorage.list() : [];
  const mappings = selection.mappings ? mappingStorage.list() : [];
  const templateReferences: BackupManifest['templates'] = [];
  const artifactReferences: BackupManifest['artifacts'] = [];

  for (const [index, template] of templates.entries()) {
    const path = `files/models/${index}.bin`;
    zip.file(path, template.original);
    const { original: _original, ...metadata } = template;
    templateReferences.push({ ...metadata, path });
  }
  for (const [index, artifact] of artifacts.entries()) {
    const path = `files/documents/${index}.bin`;
    zip.file(path, artifact.blob);
    const { blob: _blob, ...metadata } = artifact;
    artifactReferences.push({ ...metadata, path });
  }

  const manifest: BackupManifest = {
    format: 'docos-local-backup', version: 1, createdAt: new Date().toISOString(), selection,
    mappings, history, settings: selection.settings ? settingsStorage.get() : null,
    templates: templateReferences, artifacts: artifactReferences,
  };
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 5 } });
}

export async function readLocalBackup(file: Blob): Promise<RestoredBackup> {
  let zip: JSZip;
  try { zip = await JSZip.loadAsync(file, { checkCRC32: true }); }
  catch { throw new Error('O arquivo não é um backup DOC.OS íntegro ou está corrompido.'); }
  const manifestFile = zip.file('manifest.json');
  if (!manifestFile) throw new Error('O backup não contém manifest.json.');
  let parsed: unknown;
  try { parsed = JSON.parse(await manifestFile.async('string')); }
  catch { throw new Error('O manifesto do backup não contém JSON válido.'); }
  if (!isObject(parsed) || parsed.format !== 'docos-local-backup' || parsed.version !== 1
    || !Array.isArray(parsed.mappings) || !Array.isArray(parsed.history) || !Array.isArray(parsed.templates)
    || !Array.isArray(parsed.artifacts) || !isObject(parsed.selection)) {
    throw new Error('Formato de backup DOC.OS não suportado ou manifesto inválido.');
  }
  const manifest = parsed as unknown as BackupManifest;
  const selectionKeys: Array<keyof BackupSelection> = ['models', 'documents', 'mappings', 'history', 'settings'];
  if (selectionKeys.some((key) => typeof manifest.selection[key] !== 'boolean')
    || !manifest.templates.every(validTemplateReference) || !manifest.artifacts.every(validArtifactReference)
    || !manifest.mappings.every((item) => isObject(item) && typeof item.id === 'string' && typeof item.name === 'string' && Array.isArray(item.associations))
    || !manifest.history.every((item) => isObject(item) && typeof item.id === 'string' && typeof item.templateName === 'string' && typeof item.spreadsheetName === 'string')) {
    throw new Error('O manifesto do backup contém registros ou seleções inválidos.');
  }
  const templates: RestoredBackup['templates'] = [];
  for (const item of manifest.templates) {
    if (!isObject(item) || !safePath(item.path, 'files/models/')) throw new Error('O backup contém referência inválida para um modelo.');
    const fileEntry = zip.file(item.path);
    if (!fileEntry) throw new Error(`O arquivo do modelo (${item.path}) não está no backup.`);
    const bytes = await fileEntry.async('uint8array');
    const { path: _path, ...metadata } = item as unknown as BackupManifest['templates'][number];
    templates.push({ metadata, original: new Blob([bytes], { type: metadata.mimeType }) });
  }
  const artifacts: RestoredBackup['artifacts'] = [];
  for (const item of manifest.artifacts) {
    if (!isObject(item) || !safePath(item.path, 'files/documents/')) throw new Error('O backup contém referência inválida para um documento.');
    const fileEntry = zip.file(item.path);
    if (!fileEntry) throw new Error(`O arquivo de documento (${item.path}) não está no backup.`);
    const bytes = await fileEntry.async('uint8array');
    const { path: _path, ...metadata } = item as unknown as BackupManifest['artifacts'][number];
    artifacts.push({ metadata, blob: new Blob([bytes], { type: metadata.mimeType }) });
  }
  if (manifest.settings !== null && (!isObject(manifest.settings)
    || typeof manifest.settings.autoApprovalThreshold !== 'number'
    || typeof manifest.settings.fileNamePattern !== 'string'
    || typeof manifest.settings.includeAuditInBatchZip !== 'boolean')) {
    throw new Error('As preferências do backup são inválidas.');
  }
  return { manifest, templates, artifacts };
}
