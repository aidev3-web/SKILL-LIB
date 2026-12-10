// Error code -> HTTP status. API shape stays { ok: false, error: <code>, errors?: [{ field, message }] }.
export const ERRORS = {
  invalid_params: 400, // a field is missing or has a bad value
  invalid_label: 400, // legacy note validation, retained by the add_note slice
  invalid_ref: 400,
  invalid_text: 400,
  link_or_text_required: 400,
  note_too_large: 413,
  invalid_command: 400, // the command envelope is malformed or its type is unknown
  producer_required: 400,
  contact_not_allowed: 400, // the text holds a phone, email or chat link (PII boundary)
  unauthorized: 401, // no valid sign-in or token
  forbidden: 403, // signed in, but the role may not do this
  token_scope: 403, // the token lacks the scope this route needs
  not_found: 404, // the record does not exist
  duplicate: 409, // a record with this identity already exists
  command_reused: 409, // the command id was used before with different content
  command_in_progress: 409, // the same command id is still running
  conflict: 409, // the record changed since it was read (version mismatch)
  ahead_of_record: 409,
  not_claimed_by_you: 409,
  job_not_running: 409,
  job_cancelled: 409, // the job was stopped from the portal (cancel_job); the worker stops its run
  job_not_open: 409, // hold_job: only an open job can be held
  job_not_held: 409, // resume_job: only a held job can be resumed
  run_key_reused: 409,
  busy_retry: 409,
  quote_required: 409,
  presentation_job_exists: 409,
  kyc_job_exists: 409,
  followup_job_exists: 409, // a follow-up draft job is already open or claimed for the lead
  feel_required: 400, // the journey step has no client-feel note yet (POST /api/v1/leads/:slug/feel) // a regenerate job is already open or claimed for the lead
  lead_read_only: 403, // only the lead's owner, an admin or an invited editor may change it
  not_lead_owner: 403, // only the lead's owner or an admin manages its edit access
  already_editor: 409,
  already_owner: 409,
  already_invited: 409,
  already_decided: 409,
  already_handled: 409, // a Google candidate was already added elsewhere or dismissed
  rate_limited: 429, // too many requests in a short time (UC-C1 chat)
  unsupported_type: 400, // upload is not application/pdf or text/markdown
  file_too_large: 413, // upload is over the 4 MB limit
  invalid_url: 400, // web source URL is not a valid https address
  too_many_sources: 409, // the lead already has 50 sources (notes not counted)
  upload_link_expired: 410, // the one-shot upload ticket is expired or unknown
  note_source_locked: 409, // a note source can be switched off but not deleted
  chunk_replaced: 410, // the source was re-processed; this chunk_id is gone
  query_too_short: 400, // search q is shorter than 2 characters
  pdf_no_text: 422, // the PDF has no extractable text (scanned)
  extract_failed: 422, // the file could not be read (a corrupt PDF)
  empty_content: 422, // the source has no usable text after cleaning
  fetch_failed: 502, // the web page could not be fetched
  page_needs_js: 422, // the page is drawn by JavaScript and no renderer is configured
  worker_timeout: 504, // no AI worker read the page within 24 hours
  render_failed: 502, // the renderer (Crawl4AI worker) could not render the page
  too_many_chunks: 422, // the source would produce more chunks than allowed
  processing_timeout: 504, // ingest took too long
  store_failed: 502, // the storage backend failed or timed out
  store_not_configured: 503, // the storage backend is not set up in this environment
  google_denied: 403, // Google refused the service account for this mailbox (no delegation, or mailbox not allowed)
  google_error: 502, // Google answered with an error or was unreachable
};

export class AppError extends Error {
  constructor(code, extra = {}) {
    if (!Object.hasOwn(ERRORS, code)) throw new TypeError(`unknown error code: ${code}`);
    super(code);
    this.code = code;
    this.status = ERRORS[code];
    this.extra = extra;
  }
}
