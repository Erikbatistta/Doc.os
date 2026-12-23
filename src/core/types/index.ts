export interface ParsedSpreadsheet {
  fileName: string;
  sheetNames: string[];
  selectedSheet: string;
  headers: string[];
  totalRows: number;
  rows: Array<Record<string, unknown>>;
  sampleRows: Array<Record<string, unknown>>;
  sheets: SpreadsheetSheet[];
  duplicateColumns: SpreadsheetColumnConflict[];
}

export type ValueProfile = 'cpf' | 'cnpj' | 'rg' | 'cep' | 'phone' | 'email' | 'date' | 'currency' | 'pix' | 'bank_branch' | 'bank_account' | 'name' | 'address' | 'text' | 'number' | 'mixed' | 'empty';
export interface SpreadsheetColumn {
  id: string;
  header: string;
  sourceHeader: string;
  index: number;
  profile: ValueProfile;
  profileConfidence: number;
  nonEmptyCount: number;
}
export interface SpreadsheetColumnConflict { normalizedHeader: string; columns: Array<{ sheetName: string; columnId: string; header: string; profile: ValueProfile }> ; conflict: boolean }
export interface SpreadsheetSheet {
  name: string;
  headerRowIndex: number;
  headers: string[];
  columns: SpreadsheetColumn[];
  rows: Array<Record<string, unknown>>;
  sampleRows: Array<Record<string, unknown>>;
  totalRows: number;
}

export interface ParsedDocumentField { marker: string; name: string; syntax: '{{}}' | '[[]]'; occurrences: number }
export interface ParsedDocument { fileName: string; text: string; fields: ParsedDocumentField[] }
export type DocumentSection = 'contracting_party' | 'representative' | 'service_provider' | 'address_contacts' | 'bank_details' | 'event_details' | 'payment_terms' | 'closing_date' | 'signatures' | 'witnesses' | 'clauses' | 'general';
export type AnchorKind = 'bracket' | 'underscore' | 'dot_line' | 'date_blank' | 'empty_after_label' | 'legacy_curly' | 'legacy_square';
export interface DocumentAnchor {
  id: string;
  label: string;
  sourceText: string;
  kind: AnchorKind;
  precedingLabel?: string;
  semanticKey?: string;
  section: DocumentSection;
  xmlPart: string;
  paragraphIndex: number;
  start: number;
  end: number;
  insertion: boolean;
  protectedFixed: boolean;
  protectionReason?: 'fixed_clause' | 'witness_block' | 'existing_fixed_value' | 'contracting_party' | 'representative';
  groupId?: string;
}
export interface DocumentBlock {
  id: string;
  xmlPart: string;
  paragraphIndex: number;
  kind: 'paragraph' | 'table_cell' | 'header' | 'footer';
  section: DocumentSection;
  text: string;
  anchors: DocumentAnchor[];
  fixedText: Array<{ text: string; protected: true }>;
}
export interface StructuredDocument extends ParsedDocument { blocks: DocumentBlock[]; anchors: DocumentAnchor[]; fileFormat?: 'docx' | 'txt' | 'rtf' }

export interface InterpretationCandidate {
  sheetName: string;
  columnId: string;
  column: string;
  columnKey: string;
  score: number;
  evidences: string[];
  rejectedReasons: string[];
}
export interface InterpretationComponent { candidate: InterpretationCandidate; transform?: 'day' | 'month_name' }
export type InterpretationStatus = 'auto_approved' | 'needs_confirmation' | 'not_found' | 'manual_confirmed';
export interface InterpretationMapping {
  anchor: DocumentAnchor;
  semanticKey: string | null;
  status: InterpretationStatus;
  score: number;
  selected: InterpretationCandidate | null;
  components?: InterpretationComponent[];
  sourceColumns?: Array<{ sheetName: string; columnId: string; column: string; columnKey: string; prefix?: string; separator?: string }>;
  protectedAuthorized?: boolean;
  transform?: 'day' | 'month_name';
  candidates: InterpretationCandidate[];
  rejectedCandidates: InterpretationCandidate[];
  decisionReason: string;
}
export interface AuditIssue { code: string; message: string; severity: 'error' | 'warning' | 'info' }
export interface AuditReport {
  valid: boolean;
  checkedAt: string;
  filledFields: Array<{ tag: string; sourceColumn: string; value: string; occurrences: number }>;
  unusedSourceFields: Array<{ column: string; value: string }>;
  emptyDocumentFields: Array<{ tag: string; sourceColumn: string | null; reason: 'unmapped' | 'empty_cell'; occurrences: number; anchorId?: string; protectedFixed?: boolean }>;
  warnings: AuditIssue[];
  errors: AuditIssue[];
  interpretation?: {
    foundData: Array<{ anchorId: string; label: string; sheetName: string; column: string; rowIndex: number; value: string; score: number; evidences: string[] }>;
    unlocated: Array<{ anchorId: string; label: string; reason: 'not_found' | 'unconfirmed' }>;
    ambiguous: Array<{ anchorId: string; label: string; candidates: InterpretationCandidate[] }>;
    conflicts: Array<{ anchorId: string; label: string; values: Array<{ sheetName: string; column: string; value: string; score: number }> }>;
    unusedColumns: Array<{ sheetName: string; column: string; value: string }>;
  };
}
export interface HistoryEntry {
  id: string;
  executedAt: string;
  spreadsheetName: string;
  templateName: string;
  totalFilled: number;
  totalPending: number;
  formatExported: 'Pendente' | 'DOCX' | 'PDF' | 'TXT' | 'RTF' | 'ZIP' | 'DOCX, PDF' | 'DOCX, TXT' | 'PDF, TXT' | 'DOCX, PDF, TXT';
}
export interface FieldMapping {
  targetField: string;
  marker: string;
  occurrences: number;
  sourceColumn: string | null;
  sourceColumns?: Array<{ sheetName: string; column: string; prefix?: string; separator?: string }>;
  status: 'exact_rule' | 'saved' | 'manual' | 'unmapped' | 'incompatible';
  incompatibility?: string;
}
export interface SavedMapping {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  associations: Array<{ targetField: string; sourceColumn: string | null; sheetName?: string; anchorId?: string }>;
  expectedHeaders: string[];
  expectedTags: string[];
}

export class ReaderError extends Error {
  constructor(public readonly code: 'UNSUPPORTED_FILE' | 'EMPTY_FILE' | 'CORRUPTED_FILE' | 'EMPTY_DATA' | 'SHEET_NOT_FOUND' | 'NO_TEXT_LAYER' | 'UNSUPPORTED_TEMPLATE', message: string) {
    super(message);
    this.name = 'ReaderError';
  }
}
