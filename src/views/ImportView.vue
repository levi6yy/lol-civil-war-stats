<template>
  <div class="view-main">
    <div class="page-head">
      <h2 class="page-title">对局录入</h2>
      <span class="page-desc"
        >上传两张结算截图自动识别，或让 AI 读图后按固定格式输出文字粘贴进来；补全英雄与位置后入库</span
      >
    </div>

    <div class="page-body">
      <!-- 全局上传提示：粘贴/拖拽后立刻能看到状态，不用盯着卡片 -->
      <div v-if="uploading" class="up-global">
        <span class="up-spin"></span>
        <span>「{{ slotLabel(uploadSlot) }}」{{ upText(uploadSlot) }}</span>
      </div>
      <el-alert
        v-if="savedMatch"
        class="saved-alert"
        type="success"
        :closable="false"
        show-icon
        :title="`已入库第 ${savedMatch.total ?? savedMatch.id} 局（记录 #${savedMatch.id}）`"
      >
        <template #default>
          <div class="saved-actions">
            <span>可以直接继续上传下一局。</span>
            <el-button size="small" type="primary" plain @click="savedMatch = null">继续录入</el-button>
            <el-button size="small" @click="goMatches">查看对局列表</el-button>
          </div>
        </template>
      </el-alert>
      <!-- 上传区 / 文字录入区 -->
      <div class="card">
        <div class="card-title">
          第一步 · {{ mode === 'ocr' ? '选择截图' : '粘贴 AI 文字' }}
          <span class="hint">{{
            mode === 'ocr'
              ? '支持拖拽、点击选择、Ctrl+V 粘贴剪贴板图片'
              : 'OCR 认不准时用这条：把两张图交给 AI，让它输出固定格式文字'
          }}</span>
          <span style="flex: 1"></span>
          <el-radio-group v-model="mode" size="small">
            <el-radio-button label="ocr">截图识别</el-radio-button>
            <el-radio-button label="text">文字录入</el-radio-button>
          </el-radio-group>
        </div>
        <div v-show="mode === 'ocr'">
          <el-row :gutter="16">
            <el-col :span="12">
              <div
                class="drop-zone"
                :class="{ 'has-image': !!baseImg, over: overSlot === 'base' }"
                @click="pick('base')"
                @dragover.prevent="overSlot = 'base'"
                @dragleave="overSlot = ''"
                @drop.prevent="onDrop($event, 'base')"
              >
                <div v-if="isSlotBusy('base')" class="up-mask">
                  <div class="up-text">{{ upText('base') }}</div>
                  <div class="up-bar">
                    <i :style="{ width: (uploadState.base.pct > 0 ? uploadState.base.pct : 8) + '%' }"></i>
                  </div>
                  <div class="up-sub">图片不会重复下载，预览已在本机生成</div>
                </div>
                <div v-else-if="uploadState.base && uploadState.base.phase === 'error'" class="up-error">
                  {{ uploadState.base.error || '上传失败，点此重试' }}
                </div>
                <template v-if="baseImg">
                  <div class="dz-cover">
                    <img :src="baseImg.dataUrl" />
                    <div class="mask">
                      <el-button size="small" text bg @click.stop="clearSlot('base')">移除</el-button>
                      <el-button size="small" text bg @click.stop="zoom(baseImg)">放大</el-button>
                    </div>
                    <div class="dz-badge">基础数据</div>
                  </div>
                </template>
                <template v-else>
                  <el-icon style="font-size: 30px; color: var(--gold)"><Picture /></el-icon>
                  <div class="dz-title">基础数据截图</div>
                  <div class="dz-tip">KDA / 金钱 / 英雄伤害 / 评价</div>
                </template>
              </div>
            </el-col>
            <el-col :span="12">
              <div
                class="drop-zone"
                :class="{ 'has-image': !!advImg, over: overSlot === 'adv' }"
                @click="pick('adv')"
                @dragover.prevent="overSlot = 'adv'"
                @dragleave="overSlot = ''"
                @drop.prevent="onDrop($event, 'adv')"
              >
                <div v-if="isSlotBusy('adv')" class="up-mask">
                  <div class="up-text">{{ upText('adv') }}</div>
                  <div class="up-bar">
                    <i :style="{ width: (uploadState.adv.pct > 0 ? uploadState.adv.pct : 8) + '%' }"></i>
                  </div>
                  <div class="up-sub">图片不会重复下载，预览已在本机生成</div>
                </div>
                <div v-else-if="uploadState.adv && uploadState.adv.phase === 'error'" class="up-error">
                  {{ uploadState.adv.error || '上传失败，点此重试' }}
                </div>
                <template v-if="advImg">
                  <div class="dz-cover">
                    <img :src="advImg.dataUrl" />
                    <div class="mask">
                      <el-button size="small" text bg @click.stop="clearSlot('adv')">移除</el-button>
                      <el-button size="small" text bg @click.stop="zoom(advImg)">放大</el-button>
                    </div>
                    <div class="dz-badge">高阶数据</div>
                  </div>
                </template>
                <template v-else>
                  <el-icon style="font-size: 30px; color: var(--gold)"><DataLine /></el-icon>
                  <div class="dz-title">高阶数据截图</div>
                  <div class="dz-tip">参团率 / 插眼 / 承受伤害 / 评价</div>
                </template>
              </div>
            </el-col>
          </el-row>

          <div style="display: flex; gap: 10px; align-items: center; margin-top: 14px; flex-wrap: wrap">
            <el-button type="primary" :loading="recognizing" :disabled="!baseImg?.path" @click="recognize">
              <el-icon><MagicStick /></el-icon><span>{{ result ? '重新识别' : '开始识别' }}</span>
            </el-button>
            <el-button v-if="recognizing" @click="cancelRecognize">取消识别</el-button>
            <el-button v-if="baseImg || advImg" @click="resetAll">清空</el-button>
            <span v-if="!recognizing" class="muted" style="font-size: 12px">{{ progressText }}</span>
            <span style="flex: 1"></span>
            <el-button v-if="result" text @click="showOcr = true">
              <el-icon><Document /></el-icon><span>查看原始 OCR 结果</span>
            </el-button>
          </div>

          <div v-if="recognizing" class="ocr-status">
            <div class="ocr-steps">
              <span
                v-for="(step, i) in OCR_STEPS"
                :key="step"
                class="ocr-step"
                :class="{ done: i < ocrStep, active: i === ocrStep }"
              >
                <i>{{ i < ocrStep ? '✓' : i + 1 }}</i>{{ step }}
              </span>
            </div>
            <div class="ocr-status-line">
              <span class="up-spin"></span>
              <span>{{ progressText }}</span>
              <span class="muted">已用 {{ elapsedText }}</span>
            </div>
            <div v-if="ocrStep === 0" class="muted ocr-tip">首次识别需要加载模型，通常会比后续慢；公网慢时请保持页面打开。</div>
          </div>
        </div>

        <!-- 文字录入 -->
        <div v-if="mode === 'text'">
          <div class="text-steps">
            <span class="step-chip">1</span> 复制提示词
            <span class="step-arrow">→</span>
            <span class="step-chip">2</span> 在 AI 里附上两张截图并粘贴提示词
            <span class="step-arrow">→</span>
            <span class="step-chip">3</span> 把 AI 输出的文字贴回下面并解析
          </div>

          <div style="display: flex; gap: 10px; align-items: center; margin-bottom: 10px; flex-wrap: wrap">
            <el-button type="primary" @click="copyPrompt">
              <el-icon><DocumentCopy /></el-icon><span>复制提示词</span>
            </el-button>
            <el-button text @click="aiPromptVisible = !aiPromptVisible">
              {{ aiPromptVisible ? '收起提示词' : '查看提示词内容' }}
            </el-button>
            <el-button text @click="showFormatHelp = true">格式说明</el-button>
            <span class="muted" style="font-size: 12px">
              提示词里已经固定好 10 人表格和填写规则，AI 照格式输出即可直接解析
            </span>
          </div>

          <el-input
            v-if="aiPromptVisible"
            type="textarea"
            :rows="11"
            :model-value="AI_PROMPT"
            readonly
            resize="none"
            style="margin-bottom: 10px"
          />

          <el-input
            v-model="aiText"
            type="textarea"
            :rows="10"
            resize="vertical"
            placeholder="把 AI 输出的整段文字粘到这里，例如：&#10;对局时间: 11-29 23:29&#10;比赛时长: 25&#10;&#10;阵营 | 选手 | 英雄 | 位置 | 击杀 | 死亡 | 助攻 | 金钱 | 英雄伤害 | 承受伤害 | 参团率 | 插眼 | 评价 | MVP&#10;败方 | dyuzz#25468 | 阿卡丽 | 上单 | 3 | 7 | 3 | 9350 | 13700 | 20100 | 35.3 | 10 | 7.7 |"
          />

          <div style="display: flex; gap: 10px; align-items: center; margin-top: 12px">
            <el-button type="primary" :loading="parsingText" :disabled="!aiText.trim()" @click="parseTextInput">
              <el-icon><MagicStick /></el-icon><span>解析文字</span>
            </el-button>
            <el-button v-if="aiText" @click="aiText = ''">清空文字</el-button>
            <span class="muted" style="font-size: 12px">{{ textProgress }}</span>
          </div>
        </div>
      </div>

      <!-- 编辑区 -->
      <div v-if="rows.length" class="card">
        <div class="card-title">
          第二步 · 核对与补全
          <span class="hint">{{ mode === 'text' ? '橙色框为文字里没有的字段，请手动补录；英雄与位置已按 AI 结果带入，可改' : '橙色框为未识别到的字段；蓝色框是按头像/英雄定位推断的，点开确认一下' }}</span>
        </div>

        <el-row :gutter="12" style="margin-bottom: 12px">
          <el-col :span="7">
            <div class="muted" style="font-size: 11.5px; margin-bottom: 4px">对局时间</div>
            <el-date-picker
              v-model="meta.match_time"
              type="datetime"
              format="YYYY-MM-DD HH:mm"
              value-format="YYYY-MM-DD HH:mm"
              style="width: 100%"
              size="small"
            />
          </el-col>
          <el-col :span="4">
            <div class="muted" style="font-size: 11.5px; margin-bottom: 4px">比赛时长（分钟）</div>
            <el-input-number v-model="meta.duration" :controls="false" :min="1" :max="180" style="width: 100%" size="small" />
          </el-col>
          <el-col :span="4">
            <div class="muted" style="font-size: 11.5px; margin-bottom: 4px">败方 / 胜方总击杀</div>
            <div class="mono" style="line-height: 24px">
              <span class="tag-lose">{{ meta.team_red_kills }}</span> /
              <span class="tag-win">{{ meta.team_blue_kills }}</span>
            </div>
          </el-col>
          <el-col :span="4">
            <div class="muted" style="font-size: 11.5px; margin-bottom: 4px">赛季</div>
            <el-select
              v-model="meta.season"
              size="small"
              style="width: 100%"
              clearable
              :placeholder="seasonOptions.length ? '选择可管理赛季' : '暂无可用赛季'"
            >
              <el-option v-for="s in seasonOptions" :key="s.name" :label="s.name" :value="s.name" />
            </el-select>
            <div v-if="isAdmin && !isSuper && !seasonOptions.length" class="muted" style="font-size: 10.5px; margin-top: 2px">
              还没有赛季权限，请到对局列表新建赛季
            </div>
          </el-col>
          <el-col :span="5">
            <div class="muted" style="font-size: 11.5px; margin-bottom: 4px">补齐工具</div>
            <el-button size="small" @click="autoAssignPositions(true)">按英雄分配位置</el-button>
            <el-button
              size="small"
              :loading="avatarBusy"
              :disabled="!baseImg?.path || recognizing"
              style="margin-left: 6px"
              @click="autoFillChampions(true)"
            >
              按头像识英雄
            </el-button>
          </el-col>
        </el-row>

        <el-alert
          v-for="(w, i) in warnings"
          :key="i"
          :title="w"
          type="warning"
          :closable="false"
          show-icon
          style="margin-bottom: 8px"
        />

        <el-table :data="rows" size="small" border style="width: 100%" row-key="key" :row-class-name="rowClass" class="edit-table">
          <el-table-column label="阵营" width="58" align="center">
            <template #default="{ row }">
              <span :class="row.is_win ? 'tag-win' : 'tag-lose'" style="font-weight: 600">
                {{ row.is_win ? '胜方' : '败方' }}
              </span>
            </template>
          </el-table-column>
          <el-table-column label="选手 ID" width="152">
            <template #default="{ row }">
              <el-input v-model="row.player_id" size="small" placeholder="选手名" />
            </template>
          </el-table-column>
          <el-table-column label="选手（可选）" width="132">
            <template #default="{ row }">
              <el-select
                v-model="row.person_name"
                size="small"
                filterable
                clearable
                allow-create
                default-first-option
                placeholder="绑定到谁"
                style="width: 100%"
              >
                <el-option v-for="n in personNames" :key="n" :label="n" :value="n" />
              </el-select>
            </template>
          </el-table-column>
          <el-table-column label="英雄" width="124">
            <template #default="{ row }">
              <el-select
                v-model="row.champion_name"
                size="small"
                filterable
                clearable
                :placeholder="row.avatar_guess ? '点此确认' : '选择英雄'"
                :filter-method="onChampionFilter"
                @visible-change="(v) => v && (championQuery = '')"
                @change="onChampionChange(row)"
                :class="{ 'missing-cell': !row.champion_name, 'suspect-cell': !row.champion_name && row.avatar_guess }"
                style="width: 100%"
              >
                <el-option-group v-if="championGroups(row).rec.length" label="本选手常用">
                  <el-option v-for="n in championGroups(row).rec" :key="'r' + n" :label="n" :value="n" />
                </el-option-group>
                <el-option-group label="全部英雄">
                  <el-option v-for="n in championGroups(row).rest" :key="'a' + n" :label="n" :value="n" />
                </el-option-group>
              </el-select>
              <div v-if="row.avatar_ok" class="avatar-note ok">头像 · {{ row.avatar_ok }}</div>
              <div v-else-if="row.avatar_guess" class="avatar-note warn">？{{ row.avatar_guess }}</div>
            </template>
          </el-table-column>
          <el-table-column label="位置" width="96">
            <template #default="{ row }">
              <el-select
                v-model="row.position"
                size="small"
                clearable
                placeholder="位置"
                :class="{ 'missing-cell': !row.position, 'suspect-cell': row.pos_from !== 'manual' && row.position && row.pos_conf < 0.5 }"
                style="width: 100%"
                @change="row.pos_from = 'manual'"
              >
                <el-option v-for="p in POSITIONS" :key="p" :label="p" :value="p" />
              </el-select>
              <div
                v-if="row.position && row.pos_from !== 'manual'"
                class="avatar-note"
                :class="row.pos_conf >= 0.5 ? 'ok' : 'warn'"
              >
                {{ row.pos_from === 'guess' ? '？按剩余位' : row.pos_conf >= 0.5 ? '英雄' : '？' }}
                {{ Math.round((row.pos_conf || 0) * 100) }}%
              </div>
            </template>
          </el-table-column>

          <el-table-column label="K / D / A" width="150">
            <template #default="{ row }">
              <div style="display: flex; gap: 3px">
                <el-input-number v-model="row.kills" :controls="false" :min="0" size="small" style="width: 48px" />
                <el-input-number v-model="row.deaths" :controls="false" :min="0" size="small" style="width: 48px" />
                <el-input-number v-model="row.assists" :controls="false" :min="0" size="small" style="width: 48px" />
              </div>
            </template>
          </el-table-column>

          <el-table-column
            v-for="col in numCols"
            :key="col.key"
            :label="col.label"
            :width="col.width"
          >
            <template #default="{ row }">
              <el-input-number
                v-model="row[col.key]"
                :controls="false"
                :min="0"
                :precision="col.precision || 0"
                size="small"
                :class="{ 'missing-cell': isMissing(row, col.key) }"
                style="width: 100%"
              />
            </template>
          </el-table-column>

          <el-table-column label="MVP" width="50" align="center">
            <template #default="{ row }">
              <el-checkbox v-model="row.is_mvp" :true-value="1" :false-value="0" />
            </template>
          </el-table-column>
        </el-table>

        <div class="pv-wrap">
          <div class="card-title" style="margin: 14px 0 8px">
            进阶指标预览
            <span class="hint">按当前数字实时计算：分位置权重 + 同位置归一化，入库后会再按全场统一复核</span>
            <span v-if="!meta.duration" class="hint" style="color: #e6a23c; margin-left: 8px">
              未填「比赛时长」，分钟伤害 / 分钟插眼 暂时算不出来
            </span>
          </div>
          <el-table :data="rows" size="small" border>
            <el-table-column label="阵营" width="60">
              <template #default="{ row }">
                <span :class="row.is_win ? 'tag-win' : 'tag-lose'">{{ row.is_win ? '胜' : '负' }}</span>
              </template>
            </el-table-column>
            <el-table-column label="选手" min-width="120">
              <template #default="{ row }">{{ row.player_id }}</template>
            </el-table-column>
            <el-table-column label="伤害占比" width="84" align="center">
              <template #default="{ row }">{{ row.pv ? fmt2(row.pv.damage_ratio, '%') : '—' }}</template>
            </el-table-column>
            <el-table-column label="承伤占比" width="84" align="center">
              <template #default="{ row }">{{ row.pv ? fmt2(row.pv.tank_ratio, '%') : '—' }}</template>
            </el-table-column>
            <el-table-column label="伤转率" width="78" align="center">
              <template #default="{ row }">{{ row.pv ? fmt2(row.pv.damage_conversion, '') : '—' }}</template>
            </el-table-column>
            <el-table-column label="承伤差(pt)" width="94" align="center">
              <template #default="{ row }">{{ row.pv ? fmt2(row.pv.tank_conversion, '') : '—' }}</template>
            </el-table-column>
            <el-table-column label="经济兑现" width="84" align="center">
              <template #default="{ row }">
                <span :class="row.pv && row.pv.economy_rate >= 1 ? 'tag-win' : ''">
                  {{ row.pv && row.pv.economy_rate != null ? fmt2(row.pv.economy_rate, '') : '—' }}
                </span>
              </template>
            </el-table-column>
            <el-table-column label="分钟伤害" width="86" align="center">
              <template #default="{ row }">{{ row.pv && row.pv.damage_per_min != null ? row.pv.damage_per_min : '—' }}</template>
            </el-table-column>
            <el-table-column label="分钟插眼" width="86" align="center">
              <template #default="{ row }">{{ row.pv && row.pv.ward_per_min != null ? fmt2(row.pv.ward_per_min, '') : '—' }}</template>
            </el-table-column>
            <el-table-column label="KDA" width="70" align="center">
              <template #default="{ row }">{{ row.pv ? fmt2(row.pv.kda_factor, '') : '—' }}</template>
            </el-table-column>
            <el-table-column label="标签" min-width="170">
              <template #default="{ row }">
                <el-tag
                  v-for="t in row.pv?.tags || []"
                  :key="t"
                  size="small"
                  effect="plain"
                  style="margin: 1px 3px 1px 0"
                  >{{ t }}</el-tag
                >
              </template>
            </el-table-column>
            <el-table-column label="评分" width="92" align="center">
              <template #default="{ row }">
                <span style="color: var(--gold); font-weight: 700">{{ row.pv?.comprehensive_score ?? '—' }}</span>
                <span v-if="row.pv?.comprehensive_score != null" class="grade-tag" :style="{ color: gradeOf(row.pv.comprehensive_score).color }">
                  {{ gradeOf(row.pv.comprehensive_score).letter }}
                </span>
              </template>
            </el-table-column>
          </el-table>
        </div>

        <div style="display: flex; gap: 10px; margin-top: 14px; align-items: center">
          <el-button type="primary" :loading="saving" @click="save">
            <el-icon><Select /></el-icon><span>确认入库</span>
          </el-button>
          <el-button @click="recalcPreview">刷新指标预览</el-button>
          <span class="muted" style="font-size: 12px">{{ readyHint }}</span>
        </div>
      </div>

      <div v-else class="card">
        <StatePanel
          type="empty"
          :title="mode === 'ocr' ? '先上传并识别截图' : '先粘贴 AI 输出的文字并解析'"
          :description="
            mode === 'ocr'
              ? '识别结果会显示在这里，用于核对与补全英雄、位置和各项数据'
              : '解析结果会显示在这里，用于核对与补全英雄、位置和各项数据'
          "
        />
      </div>
    </div>

    <!-- 文字格式说明 -->
    <el-dialog v-model="showFormatHelp" title="文字录入的格式说明" width="min(92vw, 720px)" top="6vh">
      <div class="fmt-help">
        <p>整段文字由两部分组成：<b>4 行对局信息</b> + <b>1 行表头 + 10 行选手数据</b>，字段之间用竖线 <code>|</code> 分隔。</p>
        <pre>对局时间: 11-29 23:29
比赛时长: 25
败方击杀: 17
胜方击杀: 28

阵营 | 选手 | 英雄 | 位置 | 击杀 | 死亡 | 助攻 | 金钱 | 英雄伤害 | 承受伤害 | 参团率 | 插眼 | 评价 | MVP
败方 | dyuzz | 阿卡丽 | 上单 | 3 | 7 | 3 | 9350 | 13700 | 20100 | 35.3 | 10 | 7.7 |
胜方 | 半打西瓜 | 伊泽瑞尔 | ADC | 4 | 2 | 12 | 7890 | 12900 | | | | 8.6 | 1</pre>
        <ul class="fmt-rules">
          <li>对局信息 4 行可以缺省，程序会用选手数据自动累加击杀数。</li>
          <li>选手只写游戏名，不要写「#尾号」。</li>
          <li>表头顺序可以不同，但列名要能认出来（阵营/选手/英雄/位置/击杀/死亡/助攻/金钱/伤害/承受伤害/参团率/插眼/评价/MVP）。</li>
          <li>没有的数据留空（两个竖线之间什么都不写），不要填 0。</li>
          <li>数字不要带 k、万、% 等符号；英雄写官方中文名，别名（如「剑魔」「EZ」）也能自动对上。</li>
          <li>markdown 表格（带 --- 分隔行）、全角符号、多空格分隔都能吃。</li>
        </ul>
      </div>
    </el-dialog>

    <!-- 大图预览 -->
    <el-dialog v-model="zoomVisible" title="截图预览" width="min(96vw, 80vw)" top="4vh">
      <img v-if="zoomImg" :src="zoomImg" style="width: 100%; border-radius: 8px" />
    </el-dialog>

    <!-- 原始 OCR -->
    <el-drawer v-model="showOcr" title="原始 OCR 识别结果（对照核对用）" size="min(94vw, 520px)">
      <div v-for="(ocr, idx) in ocrList" :key="idx">
        <div class="card-title">{{ idx === 0 ? '基础数据截图' : '高阶数据截图' }}</div>
        <div class="mono" style="font-size: 11.5px; line-height: 1.9">
          <div v-for="(b, i) in ocr.blocks" :key="i">
            <span class="muted">({{ Math.round(b.x) }},{{ Math.round(b.y) }})</span>
            <span style="margin-left: 8px">{{ b.text }}</span>
            <span class="muted" style="margin-left: 6px">{{ (b.score * 100).toFixed(0) }}%</span>
          </div>
        </div>
      </div>
    </el-drawer>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { api, db, POSITIONS } from '../api'
import { canManageSeason, isAdmin, isSuper } from '../auth'
import { buildChampionIndex, championMatches } from '../champion-index'
import { AI_PROMPT } from '../ai-prompt'
import { gradeOf } from '../scoring'
import StatePanel from '../components/StatePanel.vue'
import championPositions from '../../electron/champion-positions.js'

const emit = defineEmits(['navigate', 'changed'])

const mode = ref('ocr')
const aiText = ref('')
const parsingText = ref(false)
const textProgress = ref('')
const aiPromptVisible = ref(false)
const showFormatHelp = ref(false)

const baseImg = ref(null)
const advImg = ref(null)
const overSlot = ref('')
const recognizing = ref(false)
const saving = ref(false)
const progressText = ref('')
const result = ref(null)
const rows = ref([])
const warnings = ref([])
const savedMatch = ref(null)
const OCR_STEPS = ['识别文字', '解析字段', '头像认英雄', '生成预览']
const ocrStep = ref(-1)
const elapsedSec = ref(0)
let ocrTimer = null
let ocrQueueTimer = null
let ocrController = null
let ocrRequestId = ''
let previewSeq = 0
const meta = reactive({
  match_time: '',
  duration: 25,
  team_red_kills: 0,
  team_blue_kills: 0,
  season: 'default'
})
const seasons = ref([])
const seasonOptions = computed(() => (seasons.value || []).filter((s) => canManageSeason(s.name)))
const champions = ref([])
const championOptions = ref([])
const suggestions = ref({})
const championQuery = ref('')
// 全量 173 个英雄只按当前搜索词过滤一次；每个选手的「常用 / 全部」分组也缓存，
// 避免模板里每个单元格重复调用 championGroups() 时反复扫全表。
const championGroupLookup = computed(() => {
  const query = championQuery.value.trim()
  const all = championOptions.value || []
  const suggestionMap = suggestions.value || {}
  const optionSet = new Set(all.map((o) => o.value))
  const filtered = query ? all.filter((o) => championMatches(o, query)) : all
  const filteredNames = filtered.map((o) => o.value)
  const cache = new Map()
  function groupsFor(playerId) {
    if (cache.has(playerId)) return cache.get(playerId)
    const rec = (suggestionMap[playerId] || [])
      .map((s) => s.champion_name)
      .filter(Boolean)
      .slice(0, 6)
    const recSet = new Set(rec.filter((n) => optionSet.has(n)))
    const group = {
      rec: filteredNames.filter((n) => recSet.has(n)),
      rest: filteredNames.filter((n) => !recSet.has(n))
    }
    cache.set(playerId, group)
    return group
  }
  return { groupsFor }
})
const personNames = ref([])
const accountPersonMap = ref({})
const avatarBusy = ref(false)
// 每个槽位一套完整状态：uploading → saving → ready / error
// 不再只靠一个百分比，避免“上传完了但页面没反馈”和入口不一致。
const uploadState = reactive({ base: null, adv: null })
const busySlots = computed(() =>
  ['base', 'adv'].filter((s) => uploadState[s] && ['uploading', 'saving'].includes(uploadState[s].phase))
)
const uploading = computed(() => busySlots.value.length > 0)
const uploadSlot = computed(() => busySlots.value[0] || null)
const elapsedText = computed(() => {
  const s = Math.max(0, elapsedSec.value)
  if (s < 60) return `${s} 秒`
  return `${Math.floor(s / 60)} 分 ${String(s % 60).padStart(2, '0')} 秒`
})
const showOcr = ref(false)
const ocrList = ref([])
const zoomVisible = ref(false)
const zoomImg = ref('')

const numCols = [
  { key: 'gold', label: '金钱', width: 84 },
  { key: 'damage', label: '英雄伤害', width: 88 },
  { key: 'damage_taken', label: '承受伤害', width: 86 },
  { key: 'participation', label: '参团率%', width: 70, precision: 1 },
  { key: 'ward', label: '插眼', width: 60 },
  { key: 'score', label: '评价', width: 72, precision: 1 }
]

const readyHint = computed(() => {
  const noChamp = rows.value.filter((r) => !r.champion_name).length
  const noPos = rows.value.filter((r) => !r.position).length
  if (!rows.value.length) return ''
  if (noChamp) return `还有 ${noChamp} 名选手未选择英雄`
  if (noPos) return `还有 ${noPos} 名选手未分配位置（不影响入库，但会影响位置统计）`
  return '信息完整，可以入库'
})

function fmtOr(v, unit) {
  return v == null ? '—' : `${v}${unit}`
}

function fmt2(v, unit) {
  if (v == null) return '—'
  return String(Math.round(v * 100) / 100) + unit
}

function isMissing(row, key) {
  return Array.isArray(row.missing) && row.missing.includes(key)
}

function rowClass({ row }) {
  return row.is_win ? '' : 'row-red'
}

async function loadPersonMeta() {
  const persons = await db('listPersons')
  personNames.value = persons.map((p) => p.person_name)
  const accs = await db('listAccounts')
  const map = {}
  for (const a of accs) {
    if (!a.person_name) continue
    if (a.display_name) map[a.display_name] = a.person_name
    if (a.player_id) map[a.player_id] = a.person_name
  }
  accountPersonMap.value = map
}

onMounted(async () => {
  champions.value = await db('listChampions')
  championOptions.value = buildChampionIndex(champions.value)
  const sl = (await db('listSeasons')) || []
  seasons.value = sl
  // 默认选中当前账号有权限的第一个赛季；没有权限就留空，避免提交时才发现越权
  const names = sl.filter((s) => canManageSeason(s.name)).map((s) => s.name)
  meta.season = names.length ? names[0] : ''
  suggestions.value = await db('championSuggestions')
  await loadPersonMeta()
  document.addEventListener('paste', onPaste)
})

onUnmounted(() => {
  document.removeEventListener('paste', onPaste)
  stopOcrClock()
  stopOcrQueuePoll()
  if (ocrRequestId) api.ocrCancel(ocrRequestId).catch(() => {})
  if (ocrController) ocrController.abort()
  releaseSlot('base')
  releaseSlot('adv')
  releasePreview(zoomImg.value)
})

function isSlotBusy(slot) {
  const s = uploadState[slot]
  return !!s && ['uploading', 'saving'].includes(s.phase)
}

function releasePreview(url) {
  if (url && String(url).startsWith('blob:')) {
    try {
      URL.revokeObjectURL(url)
    } catch (_) {
      /* ignore */
    }
  }
}

function releaseSlot(slot) {
  const img = slot === 'base' ? baseImg.value : advImg.value
  releasePreview(img?.dataUrl)
  const state = uploadState[slot]
  if (state) releasePreview(state.localUrl)
  uploadState[slot] = null
}

function setSlotImage(slot, path, dataUrl) {
  if (slot === 'base') baseImg.value = { path, dataUrl }
  else advImg.value = { path, dataUrl }
}

const slotLabel = (slot) => (slot === 'base' ? '基础数据' : '高阶数据')

// 上传状态的文字：不再把“已发完、等服务器”伪装成 99%
function upText(slot) {
  const s = uploadState[slot]
  if (!s) return ''
  if (s.phase === 'uploading') return `上传中 ${s.pct || 0}%`
  if (s.phase === 'saving') return '已传完，服务器保存中…'
  if (s.phase === 'error') return s.error || '上传失败'
  return '已上传'
}

// 带进度地上传一张图到指定区域：先本地预览，再上传，绝不再从服务器拉一遍原图。
async function uploadToSlot(slot, file) {
  if (!file) return
  if (recognizing.value) {
    ElMessage.warning('正在识别，请等本轮识别完成后再换图')
    return
  }
  releaseSlot(slot)
  const localUrl = URL.createObjectURL(file)
  const startedAt = Date.now()
  uploadState[slot] = { phase: 'uploading', pct: 0, localUrl, error: '' }
  setSlotImage(slot, null, localUrl)
  try {
    const id = await api.uploadFile(file, (p, metaInfo) => {
      const s = uploadState[slot]
      if (!s) return
      s.pct = p
      if (metaInfo?.phase === 'saving') s.phase = 'saving'
      else if (metaInfo?.phase === 'uploading') s.phase = 'uploading'
    })
    const s = uploadState[slot]
    // 上传很快时也要让进度条至少被看见一次，避免“怎么又没有进度条”。
    const remain = 700 - (Date.now() - startedAt)
    if (remain > 0) await new Promise((resolve) => setTimeout(resolve, remain))
    if (!uploadState[slot]) return
    if (s) {
      s.phase = 'ready'
      s.pct = 100
      s.id = id
    }
    setSlotImage(slot, id, localUrl)
    ElMessage.success(`已上传到「${slotLabel(slot)}」区`)
  } catch (err) {
    const s = uploadState[slot]
    if (s) {
      s.phase = 'error'
      s.error = err.message || '上传失败，点此重试'
    }
    ElMessage.warning(err.message || '上传失败，点此重试')
  }
}

async function onPaste(e) {
  const items = Array.from(e.clipboardData?.items || [])
  // 有的环境里 item.type 是空的，改为按 kind=file 再看 file.type
  let item = items.find((i) => i.type && i.type.startsWith('image/'))
  if (!item) item = items.find((i) => i.kind === 'file' && i.getAsFile && /^image\//.test(i.getAsFile()?.type || ''))
  if (!item) return
  e.preventDefault()
  const slot = !baseImg.value ? 'base' : 'adv'
  // 网页版优先用剪贴板里的 File 直接上传，比 navigator.clipboard.read() 快很多
  let file = item.getAsFile ? item.getAsFile() : null
  // 个别浏览器（如夸克）拿不到 item 的 File，退回 clipboardData.files
  if (!file) {
    const list = Array.from(e.clipboardData?.files || [])
    file = list.find((f) => /^image\//.test(f.type || '')) || null
  }
  if (file && api.uploadFile) {
    await uploadToSlot(slot, file)
    return
  }
  // 拿不到 File 的浏览器：优先直接读成 File，仍然走带进度的上传；
  // 只有老桌面端才退回没有进度的 readClipboardImage。
  if (api.readClipboardFile) {
    try {
      const f = await api.readClipboardFile()
      if (f) {
        await uploadToSlot(slot, f)
        return
      }
    } catch (_) {
      /* 继续走桌面兜底 */
    }
  }
  uploadState[slot] = { phase: 'saving', pct: 100, localUrl: null, error: '' }
  try {
    const info = await api.readClipboardImage()
    const [dest] = await api.importImages([info.path])
    const dataUrl = await api.readImageDataUrl(dest)
    setSlotImage(slot, dest, dataUrl)
    if (uploadState[slot]) uploadState[slot].phase = 'ready'
    ElMessage.success(`已粘贴到「${slotLabel(slot)}」区`)
  } catch (err) {
    if (uploadState[slot]) {
      uploadState[slot].phase = 'error'
      uploadState[slot].error = err.message || '剪贴板读取失败'
    }
    ElMessage.warning(err.message || '剪贴板读取失败')
  }
}

async function pick(slot) {
  if (recognizing.value) return
  // 网页版走「选文件 → 直接上传」，这样才有进度；桌面版仍走原生选图
  if (api.pickFiles && api.uploadFile) {
    const files = await api.pickFiles(false)
    if (!files || !files.length) return
    await uploadToSlot(slot, files[0])
    return
  }
  const paths = await api.pickImages()
  if (!paths.length) return
  await setImage(slot, paths[0])
}

async function setImage(slot, srcPath) {
  releaseSlot(slot)
  if (slot === 'base') baseImg.value = null
  else advImg.value = null
  uploadState[slot] = { phase: 'saving', pct: 100, localUrl: null, error: '' }
  try {
    const [dest] = await api.importImages([srcPath])
    const dataUrl = await api.readImageDataUrl(dest)
    setSlotImage(slot, dest, dataUrl)
    if (uploadState[slot]) uploadState[slot].phase = 'ready'
  } catch (err) {
    if (uploadState[slot]) {
      uploadState[slot].phase = 'error'
      uploadState[slot].error = err.message || '读取图片失败'
    }
    throw err
  }
}

async function onDrop(e, slot) {
  overSlot.value = ''
  const f = e.dataTransfer?.files?.[0]
  if (!f) return
  if (f.type && !/image\//.test(f.type)) {
    ElMessage.warning('请拖入图片文件')
    return
  }
  const srcPath = (api.getPathForFile && api.getPathForFile(f)) || f.path || ''
  if (srcPath) {
    await setImage(slot, srcPath)
    return
  }
  if (api.uploadFile) {
    await uploadToSlot(slot, f)
    return
  }
  ElMessage.warning('没能读取到图片路径，请改用「点击选择」或 Ctrl+V 粘贴')
}

function clearSlot(slot) {
  releaseSlot(slot)
  if (slot === 'base') baseImg.value = null
  else advImg.value = null
}

function zoom(img) {
  zoomImg.value = img.dataUrl
  zoomVisible.value = true
}

function resetAll() {
  releaseSlot('base')
  releaseSlot('adv')
  baseImg.value = null
  advImg.value = null
  result.value = null
  rows.value = []
  warnings.value = []
  ocrList.value = []
  progressText.value = ''
  ocrStep.value = -1
  elapsedSec.value = 0
  if (ocrTimer) {
    clearInterval(ocrTimer)
    ocrTimer = null
  }
  stopOcrQueuePoll()
}

function goMatches() {
  savedMatch.value = null
  emit('navigate', 'matches')
}

function onChampionFilter(q) {
  championQuery.value = q || ''
}

function championGroups(row) {
  return championGroupLookup.value.groupsFor(row.player_id)
}

function startOcrClock() {
  elapsedSec.value = 0
  if (ocrTimer) clearInterval(ocrTimer)
  ocrTimer = setInterval(() => {
    elapsedSec.value += 1
  }, 1000)
}

function stopOcrClock() {
  if (ocrTimer) {
    clearInterval(ocrTimer)
    ocrTimer = null
  }
}

function stopOcrQueuePoll() {
  if (ocrQueueTimer) {
    clearInterval(ocrQueueTimer)
    ocrQueueTimer = null
  }
}

// 轮询服务端单并发队列，排队时告诉用户前面还有几位
function startOcrQueuePoll(requestId, signal) {
  stopOcrQueuePoll()
  const tick = async () => {
    if (!recognizing.value) return
    try {
      const s = await api.ocrStatus(requestId, { signal })
      if (ocrStep.value !== 0) return
      if (s.mine_running) {
        progressText.value = '正在识别截图文字（首次加载模型约需数秒）…'
      } else if (s.ahead > 0) {
        progressText.value = `OCR 排队中，前面还有 ${s.ahead} 位，请保持页面打开…`
      } else if (s.ahead === 0) {
        progressText.value = '已轮到本任务，正在启动识别…'
      } else if (s.busy) {
        progressText.value = 'OCR 服务正在处理其他任务，正在排队…'
      }
    } catch (e) {
      /* 轮询失败不影响正式识别请求 */
    }
  }
  tick()
  ocrQueueTimer = setInterval(tick, 1500)
}

function cancelRecognize() {
  if (ocrRequestId) api.ocrCancel(ocrRequestId).catch(() => {})
  if (ocrController) ocrController.abort()
}

async function recognize() {
  if (!baseImg.value?.path) {
    ElMessage.warning('请先上传基础数据截图')
    return
  }
  recognizing.value = true
  result.value = null
  rows.value = []
  warnings.value = []
  ocrStep.value = 0
  startOcrClock()
  ocrController = new AbortController()
  const signal = ocrController.signal
  const requestId = `ocr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  ocrRequestId = requestId
  try {
    progressText.value = '正在提交识别任务…'
    startOcrQueuePoll(requestId, signal)
    const paths = [baseImg.value.path, advImg.value?.path].filter(Boolean)
    const ocr = await api.recognize(paths, { signal, requestId })
    ocrList.value = ocr.results
    ocrStep.value = 1
    progressText.value = '正在解析字段并合并两张截图…'
    const parsed = await api.parseMatch(
      {
        base: ocr.results[0],
        advanced: ocr.results[1] || null,
        basePath: baseImg.value.path,
        advancedPath: advImg.value?.path
      },
      { signal }
    )
    await applyResult(parsed, { preview: false })
    ocrStep.value = 2
    progressText.value = '正在按头像识别英雄…'
    await autoFillChampions()
    ocrStep.value = 3
    progressText.value = '正在生成进阶指标预览…'
    await recalcPreview()
    ocrStep.value = 4
    progressText.value = `识别完成，用时 ${ocr.results.map((r) => r.elapsed).join(' / ')} 秒`
  } catch (e) {
    if (e?.message === '请求已取消') {
      progressText.value = '已取消识别，可以重新开始'
      ElMessage.info('已取消识别')
    } else {
      progressText.value = ''
      ElMessageBox.alert(String(e.message || e).slice(0, 800), '识别失败', { type: 'error' })
    }
  } finally {
    recognizing.value = false
    stopOcrClock()
    stopOcrQueuePoll()
    ocrController = null
    if (ocrRequestId === requestId) ocrRequestId = ''
  }
}

async function applyResult(parsed, { preview = true } = {}) {
  result.value = parsed
  meta.match_time = parsed.match_time || ''
  meta.duration = parsed.duration || 25
  meta.team_red_kills = parsed.team_red_kills || 0
  meta.team_blue_kills = parsed.team_blue_kills || 0
  warnings.value = parsed.warnings || []
  rows.value = (parsed.players || []).map((p, i) => ({
    key: `${p.team}-${i}`,
    ...p,
    player_id: p.name || p.player_id || '',
    person_name: accountPersonMap.value[p.name || p.player_id] || accountPersonMap.value[p.display_name] || '',
    champion_name: p.champion_name || null,
    position: p.position || null,
    is_mvp: p.is_mvp ? 1 : 0,
    missing: p.missing || [],
    avatar_ok: '',
    avatar_guess: '',
    pos_from: p.position ? 'manual' : '',
    pos_conf: null
  }))
  // 关键数字没识别出来时说清楚，免得以为"数据丢了"
  const lack = (fn) => rows.value.filter(fn).length
  const miss = []
  if (lack((r) => r.kills == null || r.deaths == null || r.assists == null)) miss.push(`KDA ${lack((r) => r.kills == null || r.deaths == null || r.assists == null)} 人`)
  if (lack((r) => r.gold == null)) miss.push(`金钱 ${lack((r) => r.gold == null)} 人`)
  if (lack((r) => r.damage == null)) miss.push(`英雄伤害 ${lack((r) => r.damage == null)} 人`)
  if (lack((r) => r.damage_taken == null)) miss.push(`承受伤害 ${lack((r) => r.damage_taken == null)} 人`)
  if (miss.length) {
    warnings.value = [
      ...warnings.value,
      `这些字段没识别到：${miss.join('，')}。可以直接在表格里补；也可以确认一下是不是把「高阶数据」截图放到了基础数据的位置（基础图才有 KDA / 金钱 / 英雄伤害）。`
    ]
  }

  if (preview) await recalcPreview()
}

// 选手名的归一化键：去掉 #尾号、省略号、空格
function nameKey(s) {
  return String(s || '')
    .replace(/[#＃].*$/, '')
    .replace(/[.．…\s]+$/g, '')
    .replace(/\s+/g, '')
    .toLowerCase()
}

/**
 * 按头像识别英雄：把两张截图里每行的头像跟「英雄头像」库比对，
 * 两张图结果一致或单图高分时自动填入；不一致的只给提示，交给人确认。
 * manual=true 时是用户手动点按钮触发，会给出提示消息。
 */
async function autoFillChampions(manual = false) {
  if (!baseImg.value || !ocrList.value.length || !rows.value.length) {
    if (manual) ElMessage.warning('需要先完成截图识别')
    return
  }
  avatarBusy.value = true
  try {
    const images = []
    // 只传主进程需要的字段，且必须是纯对象（Vue 的响应式代理无法跨进程结构化克隆）
    const slim = (o) => ({
      width: o.width,
      height: o.height,
      blocks: (o.blocks || []).map((b) => ({ text: b.text, x: b.x, y: b.y }))
    })
    if (baseImg.value && ocrList.value[0]) images.push({ path: baseImg.value.path, ocr: slim(ocrList.value[0]) })
    if (advImg.value && ocrList.value[1]) images.push({ path: advImg.value.path, ocr: slim(ocrList.value[1]) })
    const res = await api.matchAvatars({ images }, ocrController ? { signal: ocrController.signal } : {})
    if (!res || !res.images) return

    // name → 每张图的结果
    const byName = new Map()
    res.images.forEach((list) => {
      ;(list || []).forEach((it) => {
        const k = nameKey(it.name)
        if (!k) return
        if (!byName.has(k)) byName.set(k, [])
        byName.get(k).push(it)
      })
    })

    let filled = 0
    let doubt = 0
    const mismatched = []
    for (const row of rows.value) {
      const hits = byName.get(nameKey(row.player_id)) || []
      if (!hits.length) continue
      hits.sort((a, b) => b.score - a.score)
      const best = hits[0]
      const second = hits[1]
      const agree = second && second.champion === best.champion
      const strong = best.score >= 0.65 && best.margin >= 0.06
      const confident = agree || strong
      const choice = best.champion

      if (confident) {
        if (!row.champion_name) {
          row.champion_name = choice
          row.avatar_ok = `${(agree ? Math.max(best.score, second.score) : best.score).toFixed(2)}`
          filled++
        } else if (row.champion_name !== choice) {
          mismatched.push(`${row.player_id}：已填「${row.champion_name}」，头像像「${choice}」`)
        } else {
          row.avatar_ok = best.score.toFixed(2)
        }
      } else {
        row.avatar_guess = `${choice} ${best.score.toFixed(2)}`
        doubt++
      }
    }
    if (mismatched.length) {
      warnings.value = [
        ...warnings.value,
        `头像识别与已填英雄不一致（已保留原值）：${mismatched.join('；')}`
      ]
    }
    // 英雄齐了，顺手按英雄定位分配位置
    if (rows.value.some((r) => r.champion_name)) autoAssignPositions()
    if (manual) {
      ElMessage.success(
        `头像识别完成：自动填了 ${filled} 个${doubt ? `，${doubt} 个需人工确认` : ''}${res.elapsed ? ` · ${res.elapsed}s` : ''}`
      )
    } else if (filled || doubt) {
      ElMessage({
        message: `已按头像填入 ${filled} 个英雄${doubt ? `，${doubt} 个待确认（蓝色框）` : ''}`,
        type: 'info',
        duration: 4000
      })
    }
  } catch (e) {
    if (e?.message === '请求已取消') throw e
    if (manual) ElMessage.warning('头像识别失败：' + String(e.message || e).slice(0, 200))
  } finally {
    avatarBusy.value = false
  }
}

async function copyPrompt() {
  try {
    await navigator.clipboard.writeText(AI_PROMPT)
    ElMessage.success('提示词已复制，去 AI 里附上两张截图粘贴发送即可')
  } catch (e) {
    aiPromptVisible.value = true
    ElMessage.warning('自动复制被拦截，已展开提示词，请手动全选复制')
  }
}

async function parseTextInput() {
  if (!aiText.value.trim()) return
  parsingText.value = true
  textProgress.value = '正在解析文字…'
  try {
    const parsed = await api.parseText({ text: aiText.value })
    if (!parsed || parsed.ok === false) {
      textProgress.value = ''
      ElMessageBox.alert(parsed?.error || '解析失败', '解析失败', { type: 'error' })
      return
    }
    mode.value = 'text'
    await applyResult(parsed)
    const n = (parsed.players || []).length
    const champMissing = rows.value.filter((r) => !r.champion_name).length
    textProgress.value = `已解析 ${n} 名选手${champMissing ? `，其中 ${champMissing} 名缺英雄需手选` : ''}`
    ElMessage.success('解析完成，请核对下表')
    if (baseImg.value) await autoFillChampions()
    else if (rows.value.some((r) => r.champion_name && !r.position)) autoAssignPositions()
  } catch (e) {
    textProgress.value = ''
    ElMessageBox.alert(String(e.message || e).slice(0, 600), '解析失败', { type: 'error' })
  } finally {
    parsingText.value = false
  }
}

async function recalcPreview() {
  if (!rows.value.length) return
  const seq = ++previewSeq
  const payload = rows.value.map((r) => ({
    team: r.is_win ? 'blue' : 'red',
    position: r.position || null,
    damage: r.damage,
    damage_taken: r.damage_taken,
    gold: r.gold,
    kills: r.kills || 0,
    deaths: r.deaths || 0,
    assists: r.assists || 0,
    participation: r.participation,
    ward: r.ward
  }))
  try {
    const computedRows = await db('previewMetrics', { players: payload, duration: meta.duration })
    if (seq !== previewSeq) return
    rows.value.forEach((r, i) => {
      const c = computedRows[i]
      r.pv = c
      if (r.kills == null && c.kills != null) r.kills = c.kills
    })
  } catch (e) {
    if (seq === previewSeq) {
      warnings.value = [...warnings.value, '进阶指标预览计算失败，不影响保存；可以稍后重试。']
    }
  }
}

const POS_ORDER = ['上单', '打野', '中单', 'ADC', '辅助']

// 某英雄打某位置的权重（来自 op.gg 分位置出场占比；没有数据的英雄给均匀小权重，随便占位）
function positionWeight(champion, pos) {
  const d = championPositions[champion]
  if (!d) return 0.15
  return d[pos] || 0.02
}

/**
 * 给一个阵营（最多 5 人）算最优位置分配：让每个位置只给一个人，
 * 总分 = 各自英雄在该位置的出场占比之和最大。已经手选的位置不动。
 */
function bestAssignment(list) {
  const fixed = new Map() // 位置 -> 行
  const free = []
  for (const r of list) {
    if (r.position && POS_ORDER.includes(r.position) && !fixed.has(r.position)) fixed.set(r.position, r)
    else free.push(r)
  }
  const slots = POS_ORDER.filter((p) => !fixed.has(p))
  const n = Math.min(free.length, slots.length)
  let best = null
  const used = new Array(slots.length).fill(false)
  const pick = new Array(n)
  const dfs = (i, score) => {
    if (i === n) {
      if (!best || score > best.score) best = { score, pick: pick.slice() }
      return
    }
    for (let j = 0; j < slots.length; j++) {
      if (used[j]) continue
      used[j] = true
      pick[i] = slots[j]
      dfs(i + 1, score + positionWeight(free[i].champion_name, slots[j]))
      used[j] = false
    }
  }
  dfs(0, 0)

  const out = []
  for (const [pos, r] of fixed) {
    out.push({ row: r, position: pos, weight: positionWeight(r.champion_name, pos), fixed: true })
  }
  if (best) {
    best.pick.forEach((pos, i) => {
      out.push({ row: free[i], position: pos, weight: positionWeight(free[i].champion_name, pos) })
    })
  }
  return out
}

/** 手改英雄后，位置跟着重算（手选过的位置保持不动） */
function onChampionChange(row) {
  row.avatar_ok = ''
  row.avatar_guess = ''
  if (rows.value.some((r) => r.champion_name)) autoAssignPositions()
}

/** 按英雄定位自动分配位置（识别完英雄后自动跑一次；也可手动点按钮） */
function autoAssignPositions(manual = false) {
  const teams = [
    rows.value.filter((r) => !r.is_win),
    rows.value.filter((r) => r.is_win)
  ]
  let filled = 0
  let unsure = 0
  let kept = 0
  for (const team of teams) {
    if (!team.length) continue
    for (const it of bestAssignment(team)) {
      const r = it.row
      if (it.fixed) {
        kept++
        r.pos_from = 'manual'
        continue
      }
      if (!r.champion_name) {
        r.position = it.position
        r.pos_from = 'guess'
        r.pos_conf = it.weight
        unsure++
        continue
      }
      r.position = it.position
      r.pos_from = 'champion'
      r.pos_conf = it.weight
      if (it.weight >= 0.5) filled++
      else unsure++
    }
  }
  if (manual) {
    ElMessage.success(`已按英雄定位分配位置：${filled} 个较确定${unsure ? `，${unsure} 个待确认` : ''}${kept ? `，保留手选 ${kept} 个` : ''}`)
  }
}

async function save() {
  const noChamp = rows.value.filter((r) => !r.champion_name)
  if (noChamp.length) {
    ElMessage.warning(`还有 ${noChamp.length} 名选手未选择英雄`)
    return
  }
  const badId = rows.value.filter((r) => !String(r.player_id || '').trim())
  if (badId.length) {
    ElMessage.warning('有选手 ID 为空，请填写')
    return
  }
  if (!canManageSeason(meta.season || 'default')) {
    ElMessage.warning('没有当前赛季的管理权限，请选择自己有权管理的赛季')
    return
  }
  saving.value = true
  try {
    const payload = {
      match_time: meta.match_time,
      duration: meta.duration,
      team_red_kills: meta.team_red_kills,
      team_blue_kills: meta.team_blue_kills,
      season: meta.season,
      screenshot_base_path: baseImg.value?.path || null,
      screenshot_advanced_path: advImg.value?.path || null,
      players: rows.value.map((r) => ({
        player_id: String(r.player_id).trim(),
        display_name: String(r.player_id).trim(),
        name: String(r.player_id).trim(),
        person_name: String(r.person_name || '').trim(),
        name_text: r.name_text,
        tag: r.tag,
        team: r.is_win ? 'blue' : 'red',
        is_win: r.is_win ? 1 : 0,
        is_mvp: r.is_mvp ? 1 : 0,
        champion_name: r.champion_name,
        position: r.position,
        kills: r.kills || 0,
        deaths: r.deaths || 0,
        assists: r.assists || 0,
        gold: r.gold || 0,
        damage: r.damage || 0,
        damage_taken: r.damage_taken,
        participation: r.participation,
        ward: r.ward,
        score: r.score
      }))
    }
    let res = await db('saveMatch', payload)
    if (res?.duplicate) {
      await ElMessageBox.confirm('检测到时间、时长、比分相同的对局已存在，确定要再录入一次吗？', '重复对局', {
        type: 'warning',
        confirmButtonText: '仍然入库',
        cancelButtonText: '取消'
      })
      res = await db('saveMatch', { ...payload, force: true })
    }
    if (res?.ok) {
      const fuzzy = res.player_matches || []
      // 用真实对局数，不要拿自增 id 当序号（删过对局时 id 会比实际条数大）
      let total = null
      try {
        total = (await db('listMatches', { limit: 1 }))?.total ?? null
      } catch (e) {
        total = null
      }
      ElMessage.success(
        total != null
          ? `已入库，当前共 ${total} 局（记录编号 #${res.match_id}）`
          : `已入库：对局 #${res.match_id}`
      )
      if (fuzzy.length) {
        ElMessage({
          message: `已自动关联历史选手：${fuzzy.map((f) => `${f.from} → ${f.to}`).join('，')}`,
          type: 'info',
          duration: 6000
        })
      }
      emit('changed')
      resetAll()
      savedMatch.value = { id: res.match_id, total }
      loadPersonMeta()
    }
  } catch (e) {
    if (e !== 'cancel') ElMessageBox.alert(String(e.message || e), '入库失败', { type: 'error' })
  } finally {
    saving.value = false
  }
}
</script>

