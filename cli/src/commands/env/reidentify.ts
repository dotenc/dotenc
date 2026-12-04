import path from "node:path"
import { getEnvironmentByPath } from "../../helpers/getEnvironmentByPath"
import { replaceEnvironmentFile } from "../../helpers/replaceEnvironmentFile"
import { serializeWithNewEnvironmentId } from "../../helpers/serializeWithNewEnvironmentId"
import { validateEnvironmentName } from "../../helpers/validateEnvironmentName"

export const reidentifyCommand = async (name: string) => {
	const validation = validateEnvironmentName(name)
	if (!validation.valid) throw new Error(validation.reason)
	const filePath = path.join(process.cwd(), `.env.${name}.enc`)
	const source = await getEnvironmentByPath(filePath)
	if (source.version !== 3)
		throw new Error("Only v3 environments have an ID to replace.")
	const content = await serializeWithNewEnvironmentId(name, source)
	await replaceEnvironmentFile(filePath, content, source)
	console.log(`Assigned a new environment ID to ${name}.`)
}
