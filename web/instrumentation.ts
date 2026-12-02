export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { registerAllSchedules } = await import("@/server/scheduler");
    await registerAllSchedules();
  }
}
