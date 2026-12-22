// Is this attachment worth opening a preview for? Shared by the composer chips
// and the saved-message chips (kept apart from FilePreviewModal, which loads on
// demand). Archives are deliberately excluded: their `content` is a tool
// instruction marker ("Call extract_archive with archiveId=…"), not
// user-visible content. Any other type with text content (txt, md, code, csv,
// json, email, etc.) qualifies.
export function isAttachmentPreviewable(att) {
    if (!att) return false;
    if (att.type === 'archive') return false;
    return !!(
        att.content ||
        att.dataUrl ||
        att.attachmentId ||
        (Array.isArray(att.sheets) && att.sheets.length > 0)
    );
}
