import { describe, expect, test } from "bun:test"
import { NEXUS_REPOSITORY, nexusUpgradeInstructions } from "../src/commands/handlers/upgrade"
import { renderHelp } from "./fixture/help"

describe.concurrent("upgrade command", () => {
  test("is registered in root help and documents Nexus update", async () => {
    const root = await renderHelp(["--help"])
    const help = await renderHelp(["upgrade", "--help"])
    expect(root.exitCode).toBe(0)
    expect(root.stdout).toContain("upgrade")
    expect(root.stdout).toContain("Show how to update Nexus")
    expect(help.exitCode).toBe(0)
    expect(help.stdout).toContain("[<target>]")
    expect(help.stdout).toContain("--method")
  })

  test("instructs users to update Nexus from its repository instead of upstream OpenCode", () => {
    const text = nexusUpgradeInstructions("2.5.0-nexus")
    expect(text).toContain("Nexus 2.5.0-nexus")
    expect(text).toContain("git pull")
    expect(text).toContain("Instalar.cmd")
    expect(text).toContain(NEXUS_REPOSITORY)
  })
})
