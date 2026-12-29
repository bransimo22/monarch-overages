// Shared database settings. Both values are meant to be public: the database only answers people who sign in
// and are on the team list. Never put a secret or service_role key here.
// Leave them empty to run without a database: each browser then keeps its own data and there is no sign-in.
window.OM_CONFIG = {
  url: "https://hmhphxgftldnhxekbfnm.supabase.co",
  key: "sb_publishable_JNMUxdL2EMe8K6aWd6B_EQ_dehNMFRi",
};
// lucide-react looks for React under this name
window.react = window.React;
