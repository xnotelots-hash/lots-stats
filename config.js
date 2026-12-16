/* ============================================================
   LotsCopy Stats — static GitHub Pages config
   Fill these two values after creating the Supabase project.
   The publishable key is PUBLIC by design (safe to expose;
   all table access is blocked by RLS — data is read via RPC only).
   Use the "Publishable key" (sb_publishable_...) shown in
   Supabase Dashboard -> Settings -> API Keys (NOT the secret key).
   ============================================================ */
window.LOTS_CONFIG = {
  SUPABASE_URL: "https://ufwflhxqgqeqclyxbzii.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_CHw8_h0iXqwYq9tntjVy2w_9qGoDlyA",

  // Show only these channels (the EAs that are patched to send stats)
  // and map their Channel_? number to a friendly name on the dashboard.
  // Equities M = Channel_21, Equities R = Channel_23
  ALLOWED_CHANNELS: [21, 23],
  CHANNEL_NAMES: {
    21: "Equities M",
    23: "Equities R"
  }
};
