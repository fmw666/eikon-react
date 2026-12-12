/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_APP_NAME?: string;
  // @eikon:feature(supabase) begin
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  /** `'true'` forces the Mock services even when the Supabase env is set. */
  readonly VITE_USE_MOCK?: string;
  // @eikon:feature(supabase) end
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
