export function isPCloudConfigured(){return Boolean(process.env.PCLOUD_CLIENT_ID&&process.env.PCLOUD_CLIENT_SECRET&&process.env.PCLOUD_REDIRECT_URI)}
export function isSupabaseConfigured(){return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL&&process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)}
