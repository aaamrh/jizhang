# 账房的图标和开屏图：朱文“账”字印（红框红字、宣纸底，2026-11-24 用户选定），带一点印泥没吃满的斑驳。
# 在仓库根目录运行：powershell -ExecutionPolicy Bypass -File scripts\icons\make-icons.ps1
# 生成 app/assets 下：icon.png、android-icon-foreground/background/monochrome.png、splash-icon.png、favicon.png
# 字是霞鹜文楷（OFL），正式图标最好请人刻篆书印再替换。
Add-Type -AssemblyName System.Drawing
$root = (Resolve-Path .).Path
$pfc = New-Object System.Drawing.Text.PrivateFontCollection
$pfc.AddFontFile((Join-Path $root 'app\assets\fonts\LXGWWenKaiLite-Regular.ttf'))
$family = $pfc.Families[0]
$paper = [System.Drawing.ColorTranslator]::FromHtml('#F7F3EA')
$seal = [System.Drawing.ColorTranslator]::FromHtml('#B5322B')
$ink = [System.Drawing.ColorTranslator]::FromHtml('#2B2118')

function RoundRect([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath; $d = $r * 2
  $p.AddArc($x, $y, $d, $d, 180, 90); $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90); $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $p.CloseFigure(); return $p
}
function TextPath([string]$s, [float]$cx, [float]$cy, [float]$em) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $sf = New-Object System.Drawing.StringFormat; $sf.Alignment = 'Center'; $sf.LineAlignment = 'Center'
  $p.AddString($s, $family, 0, $em, (New-Object System.Drawing.RectangleF(($cx - $em * 2), ($cy - $em), ($em * 4), ($em * 2))), $sf)
  return $p
}
function NewCanvas([int]$w, [int]$h, $bg) {
  $bmp = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'; $g.TextRenderingHint = 'AntiAlias'; $g.InterpolationMode = 'HighQualityBicubic'
  if ($bg) { $g.Clear($bg) } else { $g.Clear([System.Drawing.Color]::Transparent) }
  return @($bmp, $g)
}
# 一方朱文印画在透明底上：红框 + 红字（字描粗一点，缩到桌面大小也不发虚），再按 seed 擦掉些小点当印泥斑驳。
# 擦是真的擦成透明，所以放在什么底上都对
function DrawSeal($g, [float]$cx, [float]$cy, [float]$side, $color, [bool]$mottle) {
  $layer = NewCanvas ([int][math]::Ceiling($side * 1.1)) ([int][math]::Ceiling($side * 1.1)) $null
  $lg = $layer[1]; $o = $side * 0.05
  $brush = New-Object System.Drawing.SolidBrush($color)
  $pen = New-Object System.Drawing.Pen($color, ($side * 0.075))
  $pen.LineJoin = 'Round'
  $hw = $side * 0.0375
  $lg.DrawPath($pen, (RoundRect ($o + $hw) ($o + $hw) ($side - 2 * $hw) ($side - 2 * $hw) ($side * 0.07)))
  $ch = TextPath '账' ($o + $side / 2) ($o + $side * 0.515) ($side * 0.70)
  $lg.FillPath($brush, $ch)
  $lg.DrawPath((New-Object System.Drawing.Pen($color, ($side * 0.016))), $ch)
  if ($mottle) {
    $rnd = New-Object System.Random(23)
    $lg.CompositingMode = 'SourceCopy'
    $clear = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::Transparent)
    for ($i = 0; $i -lt 60; $i++) {
      $edge = $rnd.NextDouble() -lt 0.8
      if ($edge) { $t = $rnd.NextDouble() * $side; $d = $rnd.NextDouble() * $side * 0.07
        switch ($rnd.Next(4)) { 0 { $px = $t; $py = $d } 1 { $px = $t; $py = $side - $d } 2 { $px = $d; $py = $t } 3 { $px = $side - $d; $py = $t } } }
      else { $px = $rnd.NextDouble() * $side; $py = $rnd.NextDouble() * $side }
      $r = $side * (0.003 + $rnd.NextDouble() * $(if ($edge) { 0.009 } else { 0.005 }))
      $lg.FillEllipse($clear, [float]($o + $px - $r), [float]($o + $py - $r), [float]($r * 2), [float]($r * 1.6))
    }
  }
  $lg.Dispose()
  $g.DrawImage($layer[0], [float]($cx - $side / 2 - $o), [float]($cy - $side / 2 - $o))
  $layer[0].Dispose()
}
function Save($pair, $path) { $pair[1].Dispose(); $pair[0].Save((Join-Path $root $path), [System.Drawing.Imaging.ImageFormat]::Png); $pair[0].Dispose(); "saved $path" }

# iOS / 通用图标：宣纸底，中间一方印
$c = NewCanvas 1024 1024 $paper; DrawSeal $c[1] 512 512 640 $seal $true; Save $c 'app\assets\icon.png'
# 安卓自适应：前景透明（桌面会裁掉外圈，印放在中间 66% 里），背景纯宣纸，单色剪影（主题图标用）
$c = NewCanvas 1024 1024 $null; DrawSeal $c[1] 512 512 540 $seal $true; Save $c 'app\assets\android-icon-foreground.png'
$c = NewCanvas 1024 1024 $paper; Save $c 'app\assets\android-icon-background.png'
$c = NewCanvas 1024 1024 $null; DrawSeal $c[1] 512 512 540 ([System.Drawing.Color]::White) $false; Save $c 'app\assets\android-icon-monochrome.png'
# 开屏：印 + 下面“账房”二字，1024 对应 288dp（app.json 的 imageWidth），内容都在中间 2/3 的圆里（安卓 12 起系统开屏只显示这个圆）。
# “账房”二字下沿在 y≈700，theme.ts 的 splashContentBottom 按它算，改位置要一起改
$c = NewCanvas 1024 1024 $null; DrawSeal $c[1] 512 440 230 $seal $true
$c[1].FillPath((New-Object System.Drawing.SolidBrush($ink)), (TextPath '账 房' 512 650 96)); Save $c 'app\assets\splash-icon.png'
$c = NewCanvas 48 48 $paper; DrawSeal $c[1] 24 24 36 $seal $false; Save $c 'app\assets\favicon.png'
