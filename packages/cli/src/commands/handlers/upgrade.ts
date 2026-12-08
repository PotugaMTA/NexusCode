import { intro, log, outro } from "@clack/prompts"
import { Effect } from "effect"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { OPENCODE_VERSION } from "../../version"

// Nexus is distributed from its own repository. The upstream updater would replace this
// build with the original OpenCode release, so the command explains how to update Nexus instead.
export const NEXUS_REPOSITORY = "https://github.com/PotugaMTA/NexusCode"

export function nexusUpgradeInstructions(version: string) {
  return [
    `Nexus ${version} is installed from source.`,
    "",
    "To update Nexus:",
    "  1. cd into your NexusCode folder",
    "  2. git pull",
    "  3. run Instalar.cmd",
    "",
    `Releases and source: ${NEXUS_REPOSITORY}`,
  ].join("\n")
}

export default Runtime.handler(
  Commands.commands.upgrade,
  Effect.fn("cli.upgrade")(function* () {
    intro("Nexus upgrade")
    log.info(nexusUpgradeInstructions(OPENCODE_VERSION))
    outro("Done")
  }),
)
