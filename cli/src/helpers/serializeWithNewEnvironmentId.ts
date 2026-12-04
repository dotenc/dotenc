import type { Environment } from "../schemas/environment"
import {
	type DecryptEnvironmentDataContext,
	reencryptEnvironmentData,
} from "./decryptEnvironment"
import { newEnvironmentIdentity } from "./environmentFormat"
import { serializeEnvironment } from "./parseEnvironmentDocument"

export const serializeWithNewEnvironmentId = async (
	name: string,
	source: Environment,
	context?: DecryptEnvironmentDataContext,
) => {
	const identity = newEnvironmentIdentity()
	const { encryptedContent } = await reencryptEnvironmentData(
		name,
		identity,
		source,
		context,
	)
	return serializeEnvironment({
		...identity,
		keys: source.keys,
		encryptedContent: encryptedContent.toString("base64"),
	})
}
