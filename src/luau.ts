// Builds the Luau scripts that run inside the Roblox place.

/** Writes a JavaScript string as a Luau string, so no text can break out into code. */
export function luauString(text: string): string {
  const escaped = text.replace(/[\\"\n\r\0]/g, (char) => {
    if (char === "\n") return "\\n";
    if (char === "\r") return "\\r";
    if (char === "\0") return "\\x00"; // "\0" would swallow digits that come after it
    return `\\${char}`;
  });
  return `"${escaped}"`;
}

/**
 * Splits an instance path into names:
 *   game.Workspace.Map           -> Workspace, Map
 *   Workspace["Dotted.Name"]     -> Workspace, Dotted.Name
 *   game:GetService("Lighting")  -> Lighting
 */
export function parseInstancePath(path: string): string[] {
  const text = path.trim();
  const part = /:GetService\(\s*(["'])(.*?)\1\s*\)|\[\s*(["'])((?:\\.|(?!\3).)*)\3\s*\]|\.?([^.:[\]]+)/gsy;
  const names: string[] = [];
  while (part.lastIndex < text.length) {
    const match = part.exec(text);
    if (!match) {
      throw new Error(
        `Can't read the instance path ${JSON.stringify(path)}. Use game.Workspace.Folder.Part, and write names that contain dots, colons or brackets as game.Workspace["My.Part"].`,
      );
    }
    names.push(match[2] ?? match[4]?.replace(/\\(.)/gs, "$1") ?? match[5]!);
  }
  if (names[0] === "game") names.shift();
  if (names[0] === "workspace") names[0] = "Workspace";
  return names;
}

/**
 * Luau function that shortens text. Results are sent as JSON, which can't hold broken
 * text, so a character that the cut splits in half (such as an emoji) is left out.
 */
const SAFE_TEXT = `local function __safeText(text, limit)
	text = string.sub(text, 1, limit)
	local length, brokenAt = utf8.len(text)
	if not length and brokenAt > #text - 3 then
		text = string.sub(text, 1, brokenAt - 1)
		length = utf8.len(text)
	end
	return if length then text else "(unreadable text)"
end`;

/** The services that can hold a game's scripts, as a Luau list. */
const SCRIPT_SERVICES = `{
	"Workspace", "ReplicatedFirst", "ReplicatedStorage", "ServerScriptService", "ServerStorage",
	"StarterGui", "StarterPack", "StarterPlayer", "Lighting", "SoundService", "Teams", "TextChatService",
}`;

/** Name of the table that reports how a save went, next to the script's own results. */
export const SAVE_REPORT_KEY = "pocketStudioSave";

/**
 * Adds a save to the end of a script.
 *
 * Code can't simply be added after a script that ends in "return ...", because Luau
 * doesn't allow anything after a return. So the script goes inside a function, then
 * the place is saved, then the script's own results are passed on. If the script has
 * an error, it stops before the save and nothing is kept.
 *
 * Before saving, every game script that was added or changed is checked for syntax
 * errors, so a typo can't break the live game. The check loads the code in a temporary
 * ModuleScript that returns before any of it runs.
 *
 * The script starts on line 1 so that line numbers in error messages stay correct.
 */
export function withSave(script: string): string {
  return `local function __main(...) ${script}
end

local function __readSources()
	local sources = {}
	for _, name in ${SCRIPT_SERVICES} do
		for _, item in game:GetService(name):GetDescendants() do
			if item:IsA("LuaSourceContainer") then
				local ok, source = pcall(function()
					return (item :: any).Source
				end)
				if ok then
					sources[item] = source
				end
			end
		end
	end
	return sources
end

local function __hasValidSyntax(name, source)
	return (pcall(function()
		local module = Instance.new("ModuleScript")
		module.Name = name;
		(module :: any).Source = "do return true end " .. source;
		(require :: any)(module)
	end))
end

local __before = __readSources()
local __results = table.pack(__main(...))

local __broken = {}
if __hasValidSyntax("PocketStudioCheck", "") then -- only trust the check if it works at all
	for item, source in __readSources() do
		if __before[item] ~= source and not __hasValidSyntax(item.Name, source) then
			table.insert(__broken, item:GetFullName())
		end
	end
end

local __report
if #__broken > 0 then
	__report = { ok = false, brokenScripts = __broken }
else
	local ok, err = pcall(function()
		game:GetService("AssetService"):SavePlaceAsync()
	end)
	__report = { ok = ok, error = if ok then nil else tostring(err) }
end
return { ${SAVE_REPORT_KEY} = __report }, table.unpack(__results, 1, __results.n)`;
}

/**
 * Script for a test server: lets the game run for a while, runs an optional check,
 * and collects what the game printed. Results there are text, so it returns JSON.
 */
export function playtestScript(check: string, seconds: number): string {
  return `local function __check(...) ${check}
end
task.wait(${Math.trunc(seconds)})
local __checked = table.pack(pcall(__check, ...))

${SAFE_TEXT}

local __logs = { errors = {}, warnings = {}, output = {} }
local __kinds = {
	[Enum.MessageType.MessageError] = __logs.errors,
	[Enum.MessageType.MessageWarning] = __logs.warnings,
	[Enum.MessageType.MessageOutput] = __logs.output,
}
local __history = game:GetService("LogService"):GetLogHistory()
for _, entry in __history do
	local list = __kinds[entry.messageType]
	if list and #list < 50 then
		table.insert(list, __safeText(entry.message, 500))
	end
end

local __HttpService = game:GetService("HttpService")
local __value = __checked[2]
if not pcall(function() __HttpService:JSONEncode({ __value }) end) then
	__value = tostring(__value)
end
return __HttpService:JSONEncode({
	checkPassed = __checked[1],
	checkResult = __value,
	errors = __logs.errors,
	warnings = __logs.warnings,
	output = __logs.output,
})`;
}

/** Luau that sets "target" to the instance at the given path. */
function findTarget(path: string, options: { mustBeUnique: boolean }): string {
  const names = parseInstancePath(path).map(luauString).join(", ");
  return `
local target = game
for _, name in { ${names} } do
	local nextTarget
	if target == game then
		local found, service = pcall(function()
			return game:GetService(name)
		end)
		if found then
			nextTarget = service
		end
	end
	if not nextTarget then
		local matches, siblings = 0, {}
		for _, child in target:GetChildren() do
			if child.Name == name then
				matches += 1
				nextTarget = nextTarget or child
			elseif #siblings < 30 then
				table.insert(siblings, child.Name)
			end
		end
		if not nextTarget then
			error(\`"{name}" was not found in {target:GetFullName()}. It contains: {table.concat(siblings, ", ")}\`, 0)
		end
		if matches > 1 and ${options.mustBeUnique} then
			error(\`{target:GetFullName()} has {matches} children named "{name}", so it is unclear which one you mean. Rename one first, or use run_luau.\`, 0)
		end
	end
	target = nextTarget
end`;
}

/** Read-only script that describes the instance tree. */
export function inspectScript(path: string, depth: number): string {
  return `${findTarget(path, { mustBeUnique: false })}

local MAX_DEPTH = ${Math.trunc(depth)}
local MAX_INSTANCES = 400 -- keeps the answer small enough for Claude to read

-- Which properties to report for each class (and the classes based on it).
local PROPERTIES = {
	{ "BasePart", { "Position", "Size", "Orientation", "Color", "Material", "Transparency", "Anchored", "CanCollide" } },
	{ "Part", { "Shape" } },
	{ "MeshPart", { "MeshId", "TextureID" } },
	{ "Model", { "PrimaryPart" } },
	{ "BaseScript", { "Enabled", "RunContext" } },
	{ "ValueBase", { "Value" } },
	{ "Light", { "Brightness", "Color", "Enabled" } },
	{ "Lighting", { "ClockTime", "Brightness", "Ambient", "OutdoorAmbient" } },
	{ "Attachment", { "Position" } },
	{ "WeldConstraint", { "Part0", "Part1" } },
	{ "Decal", { "Texture", "Face", "Transparency" } },
	{ "Sound", { "SoundId", "Volume", "Looped" } },
	{ "ProximityPrompt", { "ActionText", "ObjectText" } },
	{ "Humanoid", { "Health", "MaxHealth", "WalkSpeed" } },
	{ "GuiObject", { "Position", "Size", "Visible", "BackgroundColor3" } },
	{ "TextLabel", { "Text", "TextColor3" } },
	{ "TextButton", { "Text", "TextColor3" } },
	{ "TextBox", { "Text", "TextColor3" } },
	{ "ImageLabel", { "Image" } },
	{ "ImageButton", { "Image" } },
}

${SAFE_TEXT}
local safeText = __safeText

-- JSON can't hold infinite numbers either.
local function safeNumber(number)
	if number ~= number or math.abs(number) == math.huge then
		return tostring(number)
	end
	return math.round(number * 1000) / 1000
end

local function simplify(value)
	local kind = typeof(value)
	if kind == "number" then
		return safeNumber(value)
	elseif kind == "boolean" then
		return value
	elseif kind == "Vector3" then
		return { safeNumber(value.X), safeNumber(value.Y), safeNumber(value.Z) }
	elseif kind == "Color3" then
		return "#" .. value:ToHex()
	elseif kind == "EnumItem" then
		return value.Name
	elseif kind == "Instance" then
		return safeText(value:GetFullName())
	end
	return safeText(tostring(value), 200)
end

local function describe(instance)
	local node = { name = safeText(instance.Name), class = instance.ClassName }

	local properties = {}
	for _, entry in PROPERTIES do
		if instance:IsA(entry[1]) then
			for _, property in entry[2] do
				local ok, value = pcall(function()
					return instance[property]
				end)
				if ok and value ~= nil then
					properties[property] = simplify(value)
				end
			end
		end
	end
	if instance:IsA("Model") and not instance:IsA("WorldRoot") then
		properties.PivotPosition = simplify(instance:GetPivot().Position)
	end
	if instance:IsA("LuaSourceContainer") then
		local ok, source = pcall(function()
			return (instance :: any).Source
		end)
		if ok then
			properties.Lines = #string.split(source, "\\n")
		end
	end
	if next(properties) then
		node.properties = properties
	end

	local attributes = {}
	for name, value in instance:GetAttributes() do
		attributes[safeText(name)] = simplify(value)
	end
	if next(attributes) then
		node.attributes = attributes
	end
	return node
end

-- Go level by level, so a limit cuts off the deepest instances first.
local root = describe(target)
local queue = { { instance = target, node = root, depth = 0 } }
local count, position, truncated = 1, 1, false
while queue[position] do
	local item = queue[position]
	position += 1
	local children = item.instance:GetChildren()
	if #children > 0 then
		item.node.childCount = #children
		if item.depth < MAX_DEPTH then
			local list = {}
			for _, child in children do
				if count >= MAX_INSTANCES then
					truncated = true
					break
				end
				count += 1
				local node = describe(child)
				table.insert(list, node)
				table.insert(queue, { instance = child, node = node, depth = item.depth + 1 })
			end
			if #list > 0 then
				item.node.children = list
			end
		end
	end
end

return { path = safeText(target:GetFullName()), instancesShown = count, truncated = truncated, tree = root }`;
}

/** The most source code to return at once. Claude accepts tool results of about 150,000 characters. */
const MAX_SOURCE_CHARS = 120_000;

/**
 * Reads many scripts in one run. A path to anything else, such as a folder or "game",
 * reads every script inside it. One wrong path doesn't stop the others.
 */
export function readScriptsScript(paths: string[]): string {
  const blocks = paths.map(
    (path) => `
do
	local ok, problem = pcall(function()${findTarget(path, { mustBeUnique: true })}
		__collect(target)
	end)
	if not ok then
		table.insert(__problems, tostring(problem))
	end
end`,
  );
  return `local __scripts, __notShown, __problems, __seen, __total = {}, {}, {}, {}, 0
local function __add(item)
	if __seen[item] or not item:IsA("LuaSourceContainer") then
		return
	end
	__seen[item] = true
	local source = (item :: any).Source
	if __total + #source > ${MAX_SOURCE_CHARS} and #__scripts > 0 then
		table.insert(__notShown, item:GetFullName())
		return
	end
	__total += #source
	table.insert(__scripts, { path = item:GetFullName(), class = item.ClassName, source = source })
end
local function __collect(target)
	if target == game then
		for _, name in ${SCRIPT_SERVICES} do
			__collect(game:GetService(name))
		end
		return
	end
	__add(target)
	for _, item in target:GetDescendants() do
		__add(item)
	end
end
${blocks.join("\n")}
return { scripts = __scripts, notShown = __notShown, problems = __problems }`;
}

/** A change to one script: either all of its new code, or pieces of text to replace. */
export interface ScriptChange {
  path: string;
  source?: string | undefined;
  edits?: { find: string; replace: string }[] | undefined;
}

/** Changes many scripts in one run. Any mistake stops the run, so a save keeps all changes or none. */
export function writeScriptsScript(changes: ScriptChange[]): string {
  const blocks = changes.map(({ path, source, edits = [] }) => {
    const list = edits.map(({ find, replace }) => `{ find = ${luauString(find)}, replace = ${luauString(replace)} },`);
    return `
do${findTarget(path, { mustBeUnique: true })}
	__change(target, ${source === undefined ? "nil" : luauString(source)}, { ${list.join(" ")} })
end`;
  });
  return `local __changed = {}
local function __change(target, newSource, edits)
	local path = target:GetFullName()
	if not target:IsA("LuaSourceContainer") then
		error(\`{path} is a {target.ClassName}, not a Script, LocalScript or ModuleScript. Nothing was saved.\`, 0)
	end
	local oldSource = (target :: any).Source
	newSource = newSource or oldSource
	for number, edit in edits do
		local first, last = string.find(newSource, edit.find, 1, true)
		if not first then
			error(\`{path}, edit {number}: that text is not in the script. Read it again and copy the text exactly. Nothing was saved.\`, 0)
		elseif string.find(newSource, edit.find, first + 1, true) then
			error(\`{path}, edit {number}: that text is in the script more than once. Include more of the lines around it. Nothing was saved.\`, 0)
		end
		newSource = string.sub(newSource, 1, first - 1) .. edit.replace .. string.sub(newSource, last + 1)
	end
	(target :: any).Source = newSource
	if (target :: any).Source ~= newSource then
		error(\`Roblox did not accept the new code of {path}. Nothing was saved.\`, 0)
	end
	table.insert(__changed, {
		path = path,
		class = target.ClassName,
		oldLines = #string.split(oldSource, "\\n"),
		newLines = #string.split(newSource, "\\n"),
	})
end
${blocks.join("\n")}
return __changed`;
}
