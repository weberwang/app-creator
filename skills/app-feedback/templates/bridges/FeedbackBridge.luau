-- 开发期反馈预设桥。JSON 必须先经工作流校验，并由调用者加载。
local HttpService = game:GetService("HttpService")
local FeedbackBridge = {}
FeedbackBridge.__index = FeedbackBridge

-- 通过 JSON 复制预设，避免消费者修改预设表。
local function copy(value)
	return HttpService:JSONDecode(HttpService:JSONEncode(value))
end

-- 消费函数接收独立预设和输入，返回当前效果的清理函数。
function FeedbackBridge.new(jsonA, jsonB, consume)
	assert(type(consume) == "function", "缺少反馈消费者")
	local presetA, presetB = HttpService:JSONDecode(jsonA), HttpService:JSONDecode(jsonB)
	assert(type(presetA.event) == "string" and string.match(presetA.event, "%S") and presetA.event == presetB.event,
		"A/B 预设的事件必须一致")
	return setmetatable({
		profiles = { A = presetA, B = presetB },
		active = "A", effects = {}, consume = consume, destroyed = false,
	}, FeedbackBridge)
end

-- 禁止在释放后继续触发反馈。
function FeedbackBridge:assertLive()
	assert(not self.destroyed, "反馈桥已销毁")
end

-- 单项清理错误不能阻止其余效果停止。
function FeedbackBridge:stopEffects()
	local pending = self.effects
	self.effects = {}
	local errors = {}
	for cancel in pairs(pending) do
		local ok, problem = pcall(cancel)
		if not ok then table.insert(errors, tostring(problem)) end
	end
	assert(#errors == 0, "反馈清理失败: " .. table.concat(errors, "; "))
end

-- 返回预设副本，调用方可安全读取或调整。
function FeedbackBridge:current()
	self:assertLive()
	return copy(self.profiles[self.active])
end

-- 停止当前反馈后切换预设，后续用同一输入分别重放。
function FeedbackBridge:select(slot)
	self:assertLive()
	assert(slot == "A" or slot == "B", "预设必须为 A 或 B")
	self:stopEffects()
	self.active = slot
end

-- 启动一个效果，返回幂等清理函数供正常结束或中断使用。
function FeedbackBridge:fire(input)
	self:assertLive()
	local cleanup = self.consume(self:current(), input)
	assert(type(cleanup) == "function", "反馈消费者必须返回清理函数")
	local live = true
	local cancel
	cancel = function()
		if not live then return end
		live = false
		self.effects[cancel] = nil
		cleanup()
	end
	self.effects[cancel] = true
	return cancel
end

-- 回到本次会话加载的 A 基线。
function FeedbackBridge:rollback()
	self:select("A")
end

-- 销毁时停止未完成的效果，避免离开场景后残留计时器。
function FeedbackBridge:destroy()
	if self.destroyed then return end
	self.destroyed = true
	self:stopEffects()
	self.consume = nil
end

return FeedbackBridge
