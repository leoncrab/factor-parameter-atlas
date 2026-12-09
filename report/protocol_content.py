"""Research contract with pre-rendered, offline LaTeX mathematics."""
import html,json,re,subprocess
from pathlib import Path

from runtime import find_node

def oos_end_label(metadata):
    return metadata['data_as_of']

def render_protocol(metadata,assets):
    rows=[
      ('参数网格',r'N日收益率：\(N\in\{1,20,21,41,\ldots,481\}\)，26组；N月动量：\(N\in\{3,6,9,12,18,24\}\)、\(L\in\{0,1,2\}\)，18组；MACD柱：\(F\in\{6,9,12,15\}\)、\(S\in\{20,26,35,50\}\)、\(Q\in\{5,9,13\}\)，48组。\(L\) 对应 LagMonths，\(F,S,Q\) 分别对应 Fast、Slow、Signal。'),
      ('因子公式',r'N日收益率：\(f^{\mathrm{day}}_{i,t}(N)=\frac{C_{i,t}}{C_{i,t-N}}-1\)。'+'\n'+r'N月动量：\(f^{\mathrm{month}}_{i,t}(N,L)=\frac{C_{i,M(t)-L}}{C_{i,M(t)-N}}-1\)，\(M(t)\) 为最近已完成自然月，\(C_{i,M}\) 为该月末复权收盘价。'+'\n'+r'MACD柱：\(\mathrm{DIF}_{i,t}=\mathrm{EMA}_{F}(C_i)_t-\mathrm{EMA}_{S}(C_i)_t\)，\(f^{\mathrm{MACD}}_{i,t}=\mathrm{DIF}_{i,t}-\mathrm{EMA}_{Q}(\mathrm{DIF}_i)_t\)，不乘2。'),
      ('分段边界','样本1：2005-01-04—2009-12-31；样本2：2010-01-04—2018-12-31；样本3：2019-01-02—2024-08-31；样本外：2024-09-02—'+oos_end_label(metadata)+'。边界不重叠；非交易日不产生虚构收益。'),
      ('连续账户与归一化',r'每个参数组合从统一起点运行一个连续账户，账户、订单及指标状态跨段延续。设全局净值为 \(V_t\)，某段首个交易日为 \(a\)，则 \(\mathrm{NAV}^{(s)}_t=V_t/V_{a-1}\)，期初锚点 \(\mathrm{NAV}^{(s)}_0=1\)；首段以初始现金净值为基准。分段不产生平开仓或额外费用，段间不连线。未解决估值仍会阻止发布完整绩效，不跨缺口重启。'),
      ('IC评估',r'分别计算 \(H\in\{1,5,20\}\) 的标签；主文件默认展示 \(H=20\) 日的 Rank IC/ICIR。各段仅使用因子观察日、入场价和到期价均在本段的有效样本，跨界标签剔除。展示期限不决定策略持有期；策略持有期由滚动训练选择。'),
      ('绩效与回撤',r'令策略扣费后日收益与基准日收益分别为 \(r_t,b_t\)，日超额 \(e_t=r_t-b_t\)，有效交易日数为 \(n\)。'+'\n'+r'\(\mathrm{CAGR}(r)=\left[\prod_{t=1}^{n}(1+r_t)\right]^{252/n}-1\)，\(\mathrm{ANER}=\mathrm{CAGR}(r)-\mathrm{CAGR}(b)\)。'+'\n'+r'\(\bar e=\frac{1}{n}\sum_{t=1}^{n}e_t\)，\(s_e=\sqrt{\frac{1}{n-1}\sum_{t=1}^{n}(e_t-\bar e)^2}\)，\(\mathrm{IR}=\sqrt{252}\,\frac{\bar e}{s_e}\)。'+'\n'+r'\(\mathrm{Sortino}=\sqrt{252}\,\frac{\bar e}{\sqrt{\frac{1}{n}\sum_{t=1}^{n}\min(e_t,0)^2}}\)。下行分母使用全部对齐交易日，日超额目标为零。'+'\n'+r'\(\overline{\mathrm{IC}}_H=\frac{1}{m_H}\sum_t\mathrm{IC}_{t,H}\)，\(\mathrm{ICIR}_H=\overline{\mathrm{IC}}_H/s(\mathrm{IC}_{\cdot,H})\)，标准差采用样本标准差，ICIR不年化。'+'\n'+r'\(\mathrm{Excess\ MDD}=\min_{0\le t\le n}\left(\frac{X_t}{\max_{0\le u\le t}X_u}-1\right)\)，其中 \(X_t=\mathrm{NAV}^{(s)}_t/\mathrm{NAV}^{(b)}_t\)。峰值从期初 \(X_0=1\) 开始，报告以收益负值表示超额回撤，越接近零越好；输入字段 max_drawdown 保留正损失比例，展示值取其相反数。'),
      ('显示与评优',r'IC/ICIR保留符号，分别按 \(|\overline{\mathrm{IC}}_H|\)、\(|\mathrm{ICIR}_H|\) 评优；ANER/IR/Sortino/Excess MDD按展示数值取大。全部参数结果展示六项指标，按显示的带符号数值排序。各指标使用柔和蓝—白—红色阶，数值从小到大、颜色从蓝到红，上下限关于零对称；ANER/Excess MDD/IR/Sortino从零开始渐变。Rank IC在 \([-0.02,0.02]\) 内为中性色，ICIR在 \([-0.3,0.3]\) 内为中性色，超出区间后向负值侧蓝色、正值侧红色连续渐变。分母为零等不可定义值保留缺失并注明原因，不参与评优。红点为实测参数组合，曲面仅供显示插值。'),
    ]
    replacements={
      '账户与仓位':r'各参数点独立运行一个全局连续账户，初始现金净值 \(V_0=1\)，无货币本金；分数复权份额，无整数手数约束。目标为方向组内等权满仓，\(w_{i,t}=1/|G_t|\)（\(i\in G_t\)）；实际因费用、成交限制与未成交订单留现金，不加杠杆。',
      '窗口与EMA':r'N日窗口经过 \(N\) 个交易日、覆盖 \(N+1\) 个观测且至少80%有效，两个端点有效。月动量使用已完成自然月末，所需月末观测至少80%有效。EMA系数 \(\alpha_N=2/(N+1)\)，递推 \(E_t=\alpha_N C_t+(1-\alpha_N)E_{t-1}\)；首个完整经过 \(N\) 期且至少80%有效的窗口以有效值均值初始化，缺失当期不输出并保留状态。嵌套EMA从DIF首个有效观测起预热。',
      '因子处理':r'先对筛选后的历史池内真实交易、有效因子进行 soft MAD，再用历史一级行业与对数总市值联合中性化并截面标准化，最后五等分。'+'\n'+r'\(m_t=\operatorname{median}_i(f_{i,t})\)，\(d_t=1.4826\operatorname{median}_i|f_{i,t}-m_t|\)，\(\ell_t=m_t-3d_t\)，\(u_t=m_t+3d_t\)。当 \(d_t>0\) 时，阈值外软压缩：\(f>u_t\) 时 \(f^*=u_t+d_t\frac{f-u_t}{d_t+f-u_t}\)；\(f<\ell_t\) 时 \(f^*=\ell_t-d_t\frac{\ell_t-f}{d_t+\ell_t-f}\)，阈值内保持原值；\(d_t=0\) 时不压缩。'+'\n'+r'联合回归 \(f^*_{i,t}=\gamma_{\mathrm{industry}(i,t),t}+\beta_t\log(\mathrm{MV}_{i,t})+\varepsilon_{i,t}\)，\(z_{i,t}=(\varepsilon_{i,t}-\bar\varepsilon_t)/s_{\varepsilon,t}\)，其中 \(s_{\varepsilon,t}\) 为截面总体标准差。同值按稳定证券代码排序，组号 \(g_{i,t}=\left\lceil5\,\mathrm{rank}_{i,t}/n_t\right\rceil\)。公式与MAD为Float32，回归、标准化及账户为Float64，标准因子存Float32。',
      '滚动训练':r'每月末 \(d\) 使用最近756个交易日内的因子观察。对 \(H=1,\ldots,60\)，训练观察日集合 \(\mathcal T_{d,H}=\{t:\max(t_0,d-755)\le t,\ t+H\le d\}\)，仅保留有效日IC，且每个期限至少252个有效日。训练均值 \(\mu_H(d)=\frac{1}{|\mathcal T^{\mathrm{valid}}_{d,H}|}\sum_{t\in\mathcal T^{\mathrm{valid}}_{d,H}}\mathrm{IC}_{t,H}\)。较长期限按自身成熟时间裁尾，训练窗跨样本段连续；各段IC展示另行剔除跨段标签。',
      '选期与方向':r'阈值为 \(|\mu_1(d)|/2\)，在 \(H=1,\ldots,60\) 寻找绝对平均IC的相邻期限首次下穿并线性插值，得到半衰期 \(\tau_d\)；60日未穿越时记 \(\tau_d>60\)。选择 \(H_d=\max\{h\in\{1,5,20\}:h<\tau_d\}\)。\(\mu_{H_d}(d)<0\) 取G1，\(\mu_{H_d}(d)>0\) 取G5；训练不足、半衰期不明或方向为零时目标现金，实际卖出仍遵守成交约束。',
      '调仓时钟':r'月末更新在下一交易日开盘生效并生成新目标，之后每 \(H_d\) 个交易日调仓，直至下次月末更新；月末新目标替代旧目标并重计时。分段边界本身不触发额外操作。',
      '成交与待单':r'\(t\) 日收盘信号，使用下一交易日首笔真实成交形成的日线开盘价执行；盘中复牌不假设09:30已有报价。买入资格使用信号日指定池 buyable，以及截至信号日最近20个非零成交额观测均值 \(>500\) 万元；涨停不买、跌停不卖，只有已核验不限价事件例外。未知限价不可成交。目标权重与未成交方向冻结，每日只重试未完成方向；池调出退出，释放权重不重分配。',
      '费用':r'\(c_{\mathrm{buy}}=0.015\%\)，\(c_{\mathrm{sell}}=0.065\%\)，滑点为零；\(\mathrm{fee}_t=c_{\mathrm{buy}}B_t+c_{\mathrm{sell}}S_t\)，\(B_t,S_t\) 分别为实际买入、卖出金额。费用在成交日扣除，先卖后买；买单连同费用按可用现金同比例缩放，分段不虚构平开仓费用。',
      'IC标签价格':r'标签 \(y_{i,t,H}=C^{\mathrm{val}}_{i,t+H}/O^{\mathrm{actual}}_{i,t+1}-1\)，\(\mathrm{IC}_{t,H}=\operatorname{Spearman}_i(z_{i,t},y_{i,t,H})\)，每个截面至少10对有效证券。入场为真实复权开盘价；退出允许有停牌证据的估值沿用，但所用实际收盘来源不能早于入场日。未知价格保持缺失；\(H\in\{1,5,20\}\) 分别评估，不混合预测期限。',
    }
    standard=json.loads((Path(__file__).resolve().parent/'templates'/'标准口径文本.json').read_text(encoding='utf-8'))
    for key, value in metadata['protocol_rows']:
        # Use the standard mathematical expansion only when the submitted definition agrees.
        rows.append((key, replacements[key] if key in replacements and standard.get(key)==value else value))
    expression=re.compile(r'\\\((.*?)\\\)',re.S)
    formulas=list(dict.fromkeys(m.group(1) for _,v in rows for m in expression.finditer(v)))
    js="const fs=require('fs'),k=require(process.argv[1]);const a=JSON.parse(fs.readFileSync(0,'utf8'));process.stdout.write(JSON.stringify(a.map(s=>k.renderToString(s,{throwOnError:true,strict:'error',output:'htmlAndMathml'}))));"
    process=subprocess.run([find_node(),'-e',js,str(Path(assets)/'katex/katex.min.js')],input=json.dumps(formulas),text=True,capture_output=True,check=True,timeout=60,encoding="utf-8")
    rendered=dict(zip(formulas,json.loads(process.stdout)))
    def content(value):
        out=[];last=0
        for m in expression.finditer(value):
            out.append(html.escape(value[last:m.start()]).replace('\n','<br>'))
            out.append('<span class="latex-formula" data-latex="'+html.escape(m.group(1),quote=True)+'">'+rendered[m.group(1)]+'</span>');last=m.end()
        out.append(html.escape(value[last:]).replace('\n','<br>'));return ''.join(out)
    return '<section id="protocol"><h2>统一研究口径</h2><div class="table-wrap"><table><thead><tr><th>项目</th><th>口径</th></tr></thead><tbody>'+''.join('<tr><td>'+html.escape(k)+'</td><td>'+content(v)+'</td></tr>' for k,v in rows)+'</tbody></table></div></section>'
