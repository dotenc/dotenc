import path from "node:path"
import { reencryptEnvironmentData } from "../../helpers/decryptEnvironment"
import { newEnvironmentIdentity } from "../../helpers/environmentFormat"
import { getEnvironmentByPath } from "../../helpers/getEnvironmentByPath"
import { serializeEnvironment } from "../../helpers/parseEnvironmentDocument"
import { replaceEnvironmentFile } from "../../helpers/replaceEnvironmentFile"
import { validateEnvironmentName } from "../../helpers/validateEnvironmentName"

export const reidentifyCommand = async (name: string) => {
	const validation = validateEnvironmentName(name)
	if (!validation.valid) throw new Error(validation.reason)
	const filePath = path.join(process.cwd(), `.env.${name}.enc`)
	const source = await getEnvironmentByPath(filePath)
	if (source.version !== 3)
		throw new Error("Only v3 environments have an ID to replace.")
	const identity = newEnvironmentIdentity()
	const { encryptedContent } = await reencryptEnvironmentData(
		name,
		identity,
		source,
	)
	const content = serializeEnvironment({
		...identity,
		keys: source.keys,
		encryptedContent: encryptedContent.toString("base64"),
	})
	await replaceEnvironmentFile(filePath, content, source)
	console.log(`Assigned a new environment ID to ${name}.`)
}
