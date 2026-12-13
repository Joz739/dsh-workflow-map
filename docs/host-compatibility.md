# 宿主兼容性说明

本插件的宿主范围由 `package.json` 的 `engines.dsh` 单独决定：

```json
"engines": {
  "node": ">=20",
  "dsh": ">=0.2.1-rc.1 <0.3.0-0 || >=0.2.2-rc.1 <0.3.0-0 || >=0.3.0-rc.1 <0.4.0-0"
}
```

插件不使用 `dsh.host` 之类的自定义字段。`peerDependencies` 里的 `@deepseek-ai/dsh-agent-loop` 与 `@deepseek-ai/dsh-llm` 均为可选 peer，区间同上，只作为说明。

## 为什么是三段并集

同一个区间字符串会被两套判据读取，结论必须一致：

| 判据 | 出处 | 预发布处理 |
|---|---|---|
| DSH 启动 / 安装期 | `@deepseek-ai/dsh-app-boot` 的 `evaluatePluginCompatibility()` | `semver.satisfies(version, range, { includePrerelease: true })` |
| npm / pnpm 默认 | `engines` 字段的标准语义 | 不带 `includePrerelease`：只有与比较符同 `major.minor.patch` 元组的预发布版本才参与匹配 |

因此每一段都写成 `<元组下界-预发布标签>` 的形式：

- `>=0.2.1-rc.1 <0.3.0-0`：`0.2.1` 全系列（`rc.1`–`rc.5` 与正式版）。
- `>=0.2.2-rc.1 <0.3.0-0`：`0.2.2` 预发布链。DSH 的判据本来就接受，补这一段是为了让 npm / pnpm 的默认判据也接受。
- `>=0.3.0-rc.1 <0.4.0-0`：`0.3.0-rc.1` 起的整条 `0.3.x` 线。

上界统一写 `<x.y.0-0`：`x.y.0-0` 是该元组预发布的最小值，比 `x.y.0` 及其任何预发布都小，所以「上界以上的预发布」也被排除，不会误声称兼容下一个 minor。

## DSH 0.3.0 的启动期门禁

`0.3.0` 起，profile 组合阶段会对每个 bundle 的清单调用 `evaluatePluginCompatibility()`。未满足且没有为该 `名称@版本` 授予精确版本豁免时，该 bundle 被放进 `skippedBundles` 并跳过：

```
dsh: skipping profile bundle "dsh-workflow-map": Error: Plugin dsh-workflow-map@1.2.0
is incompatible with dsh 0.3.0-rc.1: requirements {"engines.dsh":">=0.2.1-rc.1 <0.3.0-0 || >=0.2.2-rc.3 <0.3.0-0"}.
```

跳过的是整个包：宿主半不挂载，浏览器半也不会被登记，界面上的侧栏图标与会话标签一起消失。命令 `dsh <profile> --dump-config` 能看到这一行 `skipping profile bundle`；`dsh plugin --profile <name> list` 与插件管理页也会把不满足的版本标出来。

`1.3.0` 起本插件的区间包含 `0.3.0-rc.1`，在 `0.3.0-rc.1` 上实测结果为：bundle 正常组合，浏览器半出现在启动清单中，侧栏入口渲染并可打开主视图面板。

## 升级到新的宿主版本

宿主新开 minor 时，需要确认插槽与宿主服务没有变化，再把区间上界抬到新的 `x.y.0-0` 并发布新版本。不要发布「无条件接受任意版本」的声明：启动期门禁跳过的是整包，声明写宽了会把不兼容的组合放进运行时。
