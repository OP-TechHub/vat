-- The vat-claims bucket was created (0005) for PDFs and JPEG / PNG images up to 25 MB. The IRD status period
-- documents (0038) also take WebP images, Excel, Word, CSV and text files up to 32 MB, which the bucket refused
-- ("mime type text/csv is not supported"). Widen the bucket to the file types and size the app accepts.
update storage.buckets
set
  file_size_limit = 33554432, -- 32 MB
  allowed_mime_types = array[
    'application/pdf',
    'image/jpeg', 'image/png', 'image/webp',
    -- Excel (.xlsx, .xlsm, .xls); browsers often send .csv as application/vnd.ms-excel too
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel.sheet.macroEnabled.12',
    'application/vnd.ms-excel',
    -- Word (.docx, .doc)
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/msword',
    -- CSV and text
    'text/csv', 'application/csv', 'text/plain',
    -- files whose type the browser does not know
    'application/octet-stream'
  ]
where id = 'vat-claims';
