# Generate fake handwritten signatures and POST them (demo / load test)
# Usage: powershell -ExecutionPolicy Bypass -File tools\gen-sign.ps1 [-Count 10] [-Url http://127.0.0.1:3000]
param(
  [int]$Count = 8,
  [string]$Url = "http://127.0.0.1:3000"
)

Add-Type -AssemblyName System.Drawing

# Names built from code points to avoid script encoding issues
$pool = @(
  ([char]0x674E + [char]0x6E05 + [char]0x7167),
  ([char]0x5F20 + [char]0x4F1F),
  ([char]0x738B + [char]0x82B3),
  ([char]0x5218 + [char]0x6D0B),
  ([char]0x9648 + [char]0x6668),
  ([char]0x8D75 + [char]0x5174 + [char]0x665F),
  ([char]0x6768 + [char]0x5E06),
  ([char]0x4F55 + [char]0x96EA),
  ([char]0x5B59 + [char]0x5B87),
  ([char]0x5468 + [char]0x742A)
)

$rand = New-Object System.Random
$uri = "$Url/api/sign"

for ($i = 0; $i -lt $Count; $i++) {
  $name = $pool[$rand.Next(0, $pool.Count)]

  $font = New-Object System.Drawing.Font("KaiTi", 110, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)

  # Measure first so the bitmap hugs the strokes (like the real pad export)
  $probe = New-Object System.Drawing.Bitmap(10, 10)
  $pg = [System.Drawing.Graphics]::FromImage($probe)
  $size = $pg.MeasureString($name, $font)
  $pg.Dispose()
  $probe.Dispose()

  # Keep the padding tight: the real pad export crops to the ink box + 10px.
  # A big pad here makes the name look tiny on the wall (wall sizes by image height).
  $pad = 8
  $w = [int][Math]::Ceiling($size.Width) + $pad * 2
  $h = [int][Math]::Ceiling($size.Height) + $pad * 2

  $bmp = New-Object System.Drawing.Bitmap($w, $h)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.Clear([System.Drawing.Color]::Transparent)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit

  $brush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)

  $g.TranslateTransform($w / 2, $h / 2)
  $g.RotateTransform($rand.Next(-7, 7))
  $g.DrawString($name, $font, $brush, -$size.Width / 2, -$size.Height / 2)

  $g.Dispose()

  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $b64 = [Convert]::ToBase64String($ms.ToArray())
  $bmp.Dispose()
  $ms.Dispose()

  $body = '{"image":"data:image/png;base64,' + $b64 + '"}'
  try {
    $r = Invoke-RestMethod -Uri $uri -Method Post -Body $body -ContentType "application/json"
    Write-Output ("OK   " + $r.item.id)
  } catch {
    Write-Output ("FAIL " + $_.Exception.Message)
  }

  Start-Sleep -Milliseconds 220
}
Write-Output ("done: " + $Count)
