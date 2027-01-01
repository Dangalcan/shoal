export interface ImportedManifest {
  /** The file name without its extension. */
  name: string;
  content: string;
}

/** What kubectl takes: JSON is YAML too. */
const EXTENSIONS = ['.yaml', '.yml', '.json'];

/** For the file picker. */
export const MANIFEST_FILES = EXTENSIONS.join(',');

/** Reads a YAML or JSON file the user picked or dropped. */
export function readManifestFile(file: File): Promise<ImportedManifest> {
  return new Promise((resolve, reject) => {
    const fileName = file.name.toLowerCase();
    if (!EXTENSIONS.some((extension) => fileName.endsWith(extension))) {
      reject(new Error(`Invalid file type: ${file.name}`));
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      const target = e.target;
      if (target && typeof target.result === 'string') {
        const nameWithoutExt = file.name.replace(/\.[^/.]+$/, '');
        resolve({ name: nameWithoutExt, content: target.result });
      } else {
        reject(new Error(`Failed to read file: ${file.name}`));
      }
    };
    reader.onerror = () =>
      reject(new Error(`Error reading file: ${file.name}`));
    reader.readAsText(file);
  });
}
