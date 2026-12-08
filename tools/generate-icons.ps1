# Genera los iconos PNG de la PWA a partir de un diseño vectorial simple.
# Uso: powershell -ExecutionPolicy Bypass -File .\tools\generate-icons.ps1
Add-Type -AssemblyName System.Drawing

$outDir = Join-Path $PSScriptRoot '..\assets\icons'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

function New-RoundedPath {
    param([float]$X, [float]$Y, [float]$W, [float]$H, [float]$R)
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $R * 2
    $path.AddArc($X, $Y, $d, $d, 180, 90)
    $path.AddArc($X + $W - $d, $Y, $d, $d, 270, 90)
    $path.AddArc($X + $W - $d, $Y + $H - $d, $d, $d, 0, 90)
    $path.AddArc($X, $Y + $H - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    return $path
}

function New-Icon {
    param([int]$Size, [string]$FileName, [bool]$Maskable = $false)

    $bmp = New-Object System.Drawing.Bitmap($Size, $Size)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic

    # Fondo navy con degradado sutil
    $rect = New-Object System.Drawing.Rectangle(0, 0, $Size, $Size)
    $bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        $rect,
        [System.Drawing.Color]::FromArgb(255, 15, 23, 42),
        [System.Drawing.Color]::FromArgb(255, 30, 58, 138),
        135.0)
    $g.FillRectangle($bg, $rect)

    # Escala el arte de 512 a cualquier tamaño
    $s = $Size / 512.0
    $g.ScaleTransform($s, $s)

    # Billete inclinado
    $state = $g.Save()
    $g.TranslateTransform(236, 226)
    $g.RotateTransform(-8)
    $billPath = New-RoundedPath -X (-148) -Y (-84) -W 296 -H 168 -R 16
    $billBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 248, 250, 252))
    $g.FillPath($billBrush, $billPath)
    $goldPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 245, 197, 66), 10)
    $g.DrawPath($goldPen, $billPath)
    $innerPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 15, 23, 42), 4)
    $innerPath = New-RoundedPath -X (-132) -Y (-68) -W 264 -H 136 -R 10
    $g.DrawPath($innerPen, $innerPath)
    # Línea de seguridad y detalles del billete
    $navyPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 30, 58, 138), 4)
    $g.DrawLine($navyPen, 72, -60, 72, 60)
    $g.DrawEllipse($navyPen, -86, -34, 68, 68)
    $g.DrawEllipse($navyPen, 18, -34, 68, 68)
    $g.DrawArc($navyPen, -110, -50, 210, 100, 200, 140)
    $g.Restore($state)

    # Moneda dorada
    $coinBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 245, 197, 66))
    $coinPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 15, 23, 42), 12)
    $g.FillEllipse($coinBrush, 288, 280, 168, 168)
    $g.DrawEllipse($coinPen, 288, 280, 168, 168)
    $ringPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(120, 15, 23, 42), 6)
    $g.DrawEllipse($ringPen, 314, 306, 116, 116)
    $font = New-Object System.Drawing.Font('Segoe UI', 78, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $textBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 15, 23, 42))
    $fmt = New-Object System.Drawing.StringFormat
    $fmt.Alignment = [System.Drawing.StringAlignment]::Center
    $fmt.LineAlignment = [System.Drawing.StringAlignment]::Center
    $g.DrawString('$', $font, $textBrush, (New-Object System.Drawing.RectangleF(288, 286, 168, 156)), $fmt)

    # Ondas de audio (accesibilidad / voz)
    $wavePen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(220, 255, 255, 255), 11)
    $wavePen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $wavePen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $g.DrawArc($wavePen, 76, 70, 92, 92, -55, 110)
    $g.DrawArc($wavePen, 50, 44, 144, 144, -55, 110)
    $g.DrawArc($wavePen, 24, 18, 196, 196, -55, 110)

    $g.Dispose()
    $path = Join-Path $outDir $FileName
    $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Write-Host "Creado $path"
}

New-Icon -Size 512 -FileName 'icon-512.png'
New-Icon -Size 192 -FileName 'icon-192.png'
New-Icon -Size 512 -FileName 'icon-maskable-512.png' -Maskable $true

# Apple touch icon 180 px
$bmp = New-Object System.Drawing.Bitmap(180, 180)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$src = [System.Drawing.Image]::FromFile((Join-Path $outDir 'icon-512.png'))
$g.DrawImage($src, 0, 0, 180, 180)
$g.Dispose()
$src.Dispose()
$bmp.Save((Join-Path $outDir 'apple-touch-icon.png'), [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Host 'Creado apple-touch-icon.png'

# Favicons
foreach ($size in 32, 48) {
    $bmp = New-Object System.Drawing.Bitmap($size, $size)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $src = [System.Drawing.Image]::FromFile((Join-Path $outDir 'icon-512.png'))
    $g.DrawImage($src, 0, 0, $size, $size)
    $g.Dispose()
    $src.Dispose()
    $bmp.Save((Join-Path $outDir "favicon-$size.png"), [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Write-Host "Creado favicon-$size.png"
}
