// Images in notes: which files are accepted, and how stored images are read, shown and removed.

const IMAGE_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp", "image/bmp", "image/x-ms-bmp"]);
const IMAGE_FILE_NAME = /\.(?:png|jpe?g|gif|webp|bmp)$/i;
const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
function isSupportedImageFile(file) {
  return Boolean(file) && (IMAGE_MIME_TYPES.has(String(file.type || "").toLowerCase()) || IMAGE_FILE_NAME.test(String(file.name || "")));
}
function imageFilesFromTransfer(transfer) {
  return filesFromTransfer(transfer).filter(isSupportedImageFile);
}
function filesFromTransfer(transfer) {
  const files = Array.from(transfer?.files || []);
  if (files.length) return files;
  return Array.from(transfer?.items || [])
    .filter((item) => item.kind === "file")
    .map((item) => item.getAsFile?.())
    .filter(Boolean);
}
function transferHasFiles(transfer) {
  return Array.from(transfer?.files || []).length > 0
    || Array.from(transfer?.items || []).some((item) => item.kind === "file")
    || Array.from(transfer?.types || []).includes("Files");
}

/**
 * @param {object} deps
 * @param {object} deps.api window.electronAPI.
 * @returns {{
 *   importObsidianImage(sourcePath: string): Promise<{ id: string }>,
 *   hydrateMarkdownImages(scope?: ParentNode): void,
 *   cleanupSavedImages(savedImages: Array<{ id: string }>): Promise<void>,
 * }} hydrateMarkdownImages loads the stored images in scope; one that cannot be read shows the reason
 *   as its alternative text. cleanupSavedImages removes stored images that no note uses and only logs failures.
 */
function createNoteImages({ api }) {
  const localImageUrls = new Map();
  function importObsidianImage(sourcePath) {
    return api.importLongTaskImage(sourcePath);
  }
  async function localImageUrl(id) {
    if (localImageUrls.has(id)) return localImageUrls.get(id);
    const item = await api.readLongTaskImage(id);
    if (!item?.buffer) throw new Error(tr("imageReadFailed"));
    const url = URL.createObjectURL(new Blob([item.buffer], { type: item.type || "image/png" }));
    localImageUrls.set(id, url);
    return url;
  }

  function hydrateMarkdownImages(scope = document) {
    scope.querySelectorAll?.("img[data-local-image]").forEach((image) => {
      if (image.dataset.loading === "true" || image.src) return;
      image.dataset.loading = "true";
      localImageUrl(image.dataset.localImage)
        .then((url) => { image.src = url; })
        .catch((error) => {
          image.classList.add("load-error");
          image.alt = error.message;
        })
        .finally(() => { delete image.dataset.loading; });
    });
  }
  async function cleanupSavedImages(savedImages) {
    const results = await Promise.allSettled(savedImages.map((saved) => api.discardLongTaskImage(saved.id)));
    results.forEach((result) => {
      if (result.status === "rejected") console.warn("Failed to discard an incomplete image import:", result.reason);
    });
  }
  return { importObsidianImage, hydrateMarkdownImages, cleanupSavedImages };
}
