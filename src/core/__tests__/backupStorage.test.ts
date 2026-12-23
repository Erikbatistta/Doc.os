import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { createLocalBackup, readLocalBackup } from '../storage/backupStorage';

describe('backup local versionado', () => {
  it('cria e valida backup sintético sem buscar dados do navegador', async () => {
    const archive = await createLocalBackup({ models: false, documents: false, mappings: false, history: false, settings: false });
    const restored = await readLocalBackup(archive);
    expect(restored.manifest.format).toBe('docos-local-backup');
    expect(restored.manifest.version).toBe(1);
    expect(restored.templates).toHaveLength(0);
    expect(restored.artifacts).toHaveLength(0);
  });

  it('recusa arquivo sem manifesto e versão não suportada', async () => {
    await expect(readLocalBackup(new Blob(['texto inválido']))).rejects.toThrow('backup DOC.OS íntegro');
  });  it('rejects a manifest with invalid selections or file references before restore', async () => {
    const zip = new JSZip();
    zip.file('manifest.json', JSON.stringify({ format: 'docos-local-backup', version: 1, selection: { models: true }, mappings: [], history: [], settings: null, templates: [{ path: '../outside.bin' }], artifacts: [] }));
    await expect(readLocalBackup(await zip.generateAsync({ type: 'blob' }))).rejects.toThrow('manifesto do backup');
  });
});
