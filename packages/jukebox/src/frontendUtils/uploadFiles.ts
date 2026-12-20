type FileFormats = Record<string, readonly string[]>;

export function filePickerAccept(formats: FileFormats) {
  const types = new Set(Object.values(formats).flat());
  return [...Object.keys(formats), ...types].join(",");
}

// The chooser's accept list matches extension OR MIME. Check both when a
// specific type is available, but let the server inspect untyped files.
export function matchesFileFormat(
  file: { name: string; type?: string },
  formats: FileFormats,
): boolean {
  const dot = file.name.lastIndexOf(".");
  if (dot <= 0) return false;
  const types = formats[file.name.slice(dot).toLowerCase()];
  const type = file.type?.split(";")[0].trim().toLowerCase();
  return (
    !!types &&
    (!type ||
      type === "application/octet-stream" ||
      type === "binary/octet-stream" ||
      types.includes(type))
  );
}
