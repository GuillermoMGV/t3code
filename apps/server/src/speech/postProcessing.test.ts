// Fork-only: upstream dropped this file; this test guards the environment dictionary. See CUSTOM_DEVELOPMENT.md.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as SpeechPostProcessing from "./postProcessing.ts";

const textGenerationSelection = {
  instanceId: ProviderInstanceId.make("fakeapi"),
  model: "fake-model",
};

it.effect("cleanup output keeps the environment's dictionary spellings", () =>
  Effect.gen(function* () {
    const layer = SpeechPostProcessing.layer.pipe(
      Layer.provide(
        Layer.succeed(TextGeneration.TextGeneration, {
          generateTranscriptionPostProcessing: () =>
            Effect.succeed({ transcription: "Deploy to Acme QA 2 and Volvex claim." }),
        } as unknown as TextGeneration.TextGeneration["Service"]),
      ),
      Layer.provide(
        Layer.succeed(ProviderRegistry.ProviderRegistry, {
          getProviders: Effect.succeed([]),
        } as unknown as ProviderRegistry.ProviderRegistry["Service"]),
      ),
      Layer.provide(
        ServerSettings.layerTest({
          textGenerationModelSelection: textGenerationSelection,
          speechProjectCustomWords: [
            { term: "Volvex CLAIM", aliases: ["Volvo Claim"] },
            { term: "Acmi QA2", aliases: ["Acme QA2"] },
          ],
        }),
      ),
      Layer.provide(NodeServices.layer),
    );
    const result = yield* Effect.gen(function* () {
      const postProcessing = yield* SpeechPostProcessing.SpeechPostProcessing;
      return yield* postProcessing.process({
        options: {
          speechCustomWords: [],
          speechPostProcessingPrompt: { mode: "default", customInstructions: "" },
        },
        transcript: "deploy to Acmi QA2 and Volvex CLAIM",
        draft: { text: "", selection: { start: 0, end: 0 } },
      });
    }).pipe(Effect.provide(layer));
    assert.strictEqual(result.text, "Deploy to Acmi QA2 and Volvex CLAIM.");
  }),
);
