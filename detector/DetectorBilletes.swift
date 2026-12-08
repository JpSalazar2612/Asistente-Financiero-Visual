import AppKit
import AVFoundation
import Vision
import CoreML
import QuartzCore

// MARK: - Paleta

enum Palette {
    static let background = NSColor.hex(0x0A0C10)
    static let card = NSColor.hex(0x1A1E26)
    static let cardAlt = NSColor.hex(0x232833)
    static let yellow = NSColor.hex(0xFFC13B)
    static let text = NSColor.white
    static let muted = NSColor.hex(0xA6ADBA)
    static let greenBackground = NSColor.hex(0x173A2A)
    static let greenText = NSColor.hex(0x8FE3B0)
    static let divider = NSColor.hex(0x2E3440)
}

extension NSColor {
    static func hex(_ value: UInt32) -> NSColor {
        NSColor(srgbRed: CGFloat((value >> 16) & 0xFF) / 255.0,
                green: CGFloat((value >> 8) & 0xFF) / 255.0,
                blue: CGFloat(value & 0xFF) / 255.0,
                alpha: 1.0)
    }
}

// MARK: - Datos de detección

enum ItemKind: String {
    case bill
    case coin

    var noun: String { self == .bill ? "Billete" : "Moneda" }
}

struct DetectedItem {
    let value: Int
    let kind: ItemKind
    let confidence: Double
    let box: CGRect
    let source: String

    var label: String { "\(kind.noun) $\(value)" }
    var detail: String { "\(kind.noun) de $\(formattedAmount(value))" }
}

struct ScanResult {
    var items: [DetectedItem] = []

    var isEmpty: Bool { items.isEmpty }
    var total: Int { items.reduce(0) { $0 + $1.value } }
    var key: String {
        items.map { "\($0.kind == .bill ? "b" : "c")\($0.value)" }
            .sorted()
            .joined(separator: ",")
    }

    var primary: DetectedItem? {
        items.max { $0.confidence < $1.confidence }
    }

    var aggregates: [(kind: ItemKind, value: Int, count: Int)] {
        var order: [String: (ItemKind, Int, Int)] = [:]
        for item in items {
            let key = "\(item.kind.rawValue)_\(item.value)"
            if let current = order[key] {
                order[key] = (current.0, current.1, current.2 + 1)
            } else {
                order[key] = (item.kind, item.value, 1)
            }
        }
        return order.values.sorted {
            if $0.0 != $1.0 { return $0.0 == .bill }
            return $0.1 > $1.1
        }
    }
}

// MARK: - Números en español

func spanishNumber(_ number: Int) -> String {
    guard number > 0 else { return "cero" }
    let units = ["", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve",
                 "diez", "once", "doce", "trece", "catorce", "quince", "dieciséis", "diecisiete",
                 "dieciocho", "diecinueve", "veinte", "veintiuno", "veintidós", "veintitrés",
                 "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve"]
    let tens = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"]
    let hundreds = ["", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos",
                    "seiscientos", "setecientos", "ochocientos", "novecientos"]

    func under100(_ value: Int) -> String {
        if value <= 29 { return units[value] }
        let ten = value / 10
        let unit = value % 10
        return unit == 0 ? tens[ten] : "\(tens[ten]) y \(units[unit])"
    }

    func under1000(_ value: Int) -> String {
        if value == 100 { return "cien" }
        if value < 100 { return under100(value) }
        let hundred = value / 100
        let rest = value % 100
        let prefix = hundreds[hundred]
        return rest == 0 ? prefix : "\(prefix) \(under100(rest))"
    }

    func convert(_ value: Int) -> String {
        if value < 1000 { return under1000(value) }
        if value < 1_000_000 {
            let thousands = value / 1000
            let rest = value % 1000
            let prefix = thousands == 1 ? "mil" : "\(under1000(thousands)) mil"
            return rest == 0 ? prefix : "\(prefix) \(under1000(rest))"
        }
        return String(value)
    }

    return convert(number)
}

func currencyWords(_ amount: Int) -> String {
    if amount == 0 { return "Sin elementos" }
    var words = spanishNumber(amount)
    if words.hasSuffix("veintiuno") {
        words = String(words.dropLast("veintiuno".count)) + "veintiún"
    } else if words.hasSuffix("uno") {
        words = String(words.dropLast(3)) + "un"
    }
    if amount == 1 { return "Un peso" }
    return words.prefix(1).uppercased() + words.dropFirst() + " pesos"
}

func formattedAmount(_ value: Int) -> String {
    var digits = Array(String(value))
    var groups: [String] = []
    while digits.count > 3 {
        groups.insert(String(digits.suffix(3)), at: 0)
        digits.removeLast(3)
    }
    groups.insert(String(digits), at: 0)
    return groups.joined(separator: ",")
}

// MARK: - OCR y geometría

func normalizeText(_ text: String) -> String {
    let folded = text.folding(options: [.diacriticInsensitive, .caseInsensitive],
                              locale: Locale(identifier: "es_MX"))
    var cleaned = ""
    for scalar in folded.unicodeScalars {
        if CharacterSet.alphanumerics.contains(scalar) {
            cleaned.unicodeScalars.append(scalar)
        } else {
            cleaned.append(" ")
        }
    }
    return cleaned.uppercased()
}

func recognizeLines(_ image: CGImage,
                    orientation: CGImagePropertyOrientation = .up,
                    minimumTextHeight: CGFloat = 0.01) -> [String] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    request.recognitionLanguages = ["es-MX", "en-US"]
    request.minimumTextHeight = Float(minimumTextHeight)

    let handler = VNImageRequestHandler(cgImage: image, orientation: orientation, options: [:])
    do {
        try handler.perform([request])
    } catch {
        return []
    }
    return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
}

func resizedImage(_ image: CGImage, maxSide: CGFloat) -> CGImage? {
    let width = CGFloat(image.width)
    let height = CGFloat(image.height)
    let scale = min(1, maxSide / max(width, height))
    return scaledImage(image, scale: scale)
}

func scaledImage(_ image: CGImage, scale: CGFloat) -> CGImage? {
    let targetWidth = Int(CGFloat(image.width) * scale)
    let targetHeight = Int(CGFloat(image.height) * scale)
    guard targetWidth > 0, targetHeight > 0,
          let context = CGContext(data: nil,
                                  width: targetWidth,
                                  height: targetHeight,
                                  bitsPerComponent: 8,
                                  bytesPerRow: 0,
                                  space: CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else {
        return nil
    }
    context.interpolationQuality = scale > 1 ? .high : .medium
    context.draw(image, in: CGRect(x: 0, y: 0, width: targetWidth, height: targetHeight))
    return context.makeImage()
}

func detectBillDenomination(lines: [String]) -> Int? {
    guard !lines.isEmpty else { return nil }
    let joined = normalizeText(lines.joined(separator: " "))
    let tokens = Set(joined.split(separator: " ").map(String.init))
    let hasContext = tokens.contains("BANCO") || tokens.contains("MEXICO")
        || tokens.contains("PESOS") || tokens.contains("PESO")
    guard hasContext else { return nil }

    if tokens.contains("MIL") && (tokens.contains("PESOS") || tokens.contains("PESO")) {
        return 1000
    }
    for (word, value) in [("QUINIENTOS", 500), ("DOSCIENTOS", 200),
                          ("CIEN", 100), ("CINCUENTA", 50), ("VEINTE", 20)]
    where tokens.contains(word) {
        return value
    }
    for value in [1000, 500, 200, 100, 50, 20] where tokens.contains(String(value)) {
        return value
    }
    return nil
}

func detectCoinDenomination(lines: [String]) -> Int? {
    guard !lines.isEmpty else { return nil }
    let joined = normalizeText(lines.joined(separator: " "))
    let tokens = Set(joined.split(separator: " ").map(String.init))
    guard tokens.contains("PESOS") || tokens.contains("PESO")
            || joined.contains("ESTADOS UNIDOS MEXICANOS") else {
        return nil
    }
    guard !tokens.contains("BANCO") && !tokens.contains("MEXICO") else { return nil }

    for (phrase, value) in [("UN PESO", 1), ("DOS PESOS", 2), ("CINCO PESOS", 5),
                            ("DIEZ PESOS", 10), ("VEINTE PESOS", 20)]
    where joined.contains(phrase) {
        return value
    }
    for value in [20, 10, 5, 2, 1] where tokens.contains(String(value)) {
        return value
    }
    return nil
}

// MARK: - Clasificador TensorFlow convertido a Core ML

final class MoneyClassifier {
    static let values: [String: (Int, ItemKind)] = [
        "billete_20": (20, .bill),
        "billete_100": (100, .bill),
        "billete_200": (200, .bill),
        "billete_500": (500, .bill),
        "billete_1000": (1000, .bill),
        "moneda_1": (1, .coin),
        "moneda_2": (2, .coin),
        "moneda_5": (5, .coin),
        "moneda_10": (10, .coin),
        "moneda_20": (20, .coin)
    ]

    private var model: MLModel?

    init() {
        var url = Bundle.main.url(forResource: "MoneyClassifier", withExtension: "mlmodelc")
        if url == nil,
           let override = ProcessInfo.processInfo.environment["MONEY_MODEL"] {
            url = URL(fileURLWithPath: override)
        }
        guard let url else { return }
        let configuration = MLModelConfiguration()
        configuration.computeUnits = .all
        model = try? MLModel(contentsOf: url, configuration: configuration)
    }

    func classify(_ image: CGImage) -> (key: String, value: Int, kind: ItemKind, confidence: Double)? {
        guard let model else { return nil }
        let side = 224
        let space = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
        guard let context = CGContext(data: nil,
                                      width: side,
                                      height: side,
                                      bitsPerComponent: 8,
                                      bytesPerRow: side * 4,
                                      space: space,
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else {
            return nil
        }
        context.setFillColor(CGColor(gray: 0, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: side, height: side))
        let width = CGFloat(image.width)
        let height = CGFloat(image.height)
        let scale = min(CGFloat(side) / width, CGFloat(side) / height)
        let drawWidth = width * scale
        let drawHeight = height * scale
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: (CGFloat(side) - drawWidth) / 2,
                                       y: (CGFloat(side) - drawHeight) / 2,
                                       width: drawWidth,
                                       height: drawHeight))
        guard let pixels = context.data?.assumingMemoryBound(to: UInt8.self) else { return nil }

        guard let array = try? MLMultiArray(shape: [1, 3, NSNumber(value: side), NSNumber(value: side)],
                                            dataType: .float32) else {
            return nil
        }
        let channelStride = side * side
        let destination = array.dataPointer.bindMemory(to: Float.self, capacity: channelStride * 3)
        for y in 0..<side {
            for x in 0..<side {
                let source = (y * side + x) * 4
                let target = y * side + x
                destination[target] = Float(pixels[source])
                destination[channelStride + target] = Float(pixels[source + 1])
                destination[channelStride * 2 + target] = Float(pixels[source + 2])
            }
        }

        guard let provider = try? MLDictionaryFeatureProvider(dictionary: [
            "image": MLFeatureValue(multiArray: array)
        ]), let output = try? model.prediction(from: provider) else {
            return nil
        }

        var bestLabel = ""
        var bestProbability = 0.0
        if let probabilities = output.featureValue(for: "classLabel_probs")?.dictionaryValue {
            for (rawLabel, value) in probabilities {
                guard let label = rawLabel as? String else { continue }
                let probability = value.doubleValue
                if probability > bestProbability {
                    bestProbability = probability
                    bestLabel = label
                }
            }
        } else if let label = output.featureValue(for: "classLabel")?.stringValue {
            bestLabel = label
            bestProbability = 1.0
        }

        guard let info = Self.values[bestLabel] else { return nil }
        return (bestLabel, info.0, info.1, bestProbability)
    }
}

// MARK: - Detección híbrida: rectángulos + OCR + red neuronal

func resolveCandidate(ocr: Int?,
                      ml: (key: String, value: Int, kind: ItemKind, confidence: Double)?) -> (Int, ItemKind, Double, String)? {
    if let ocr {
        // Las monedas mexicanas llevan el valor escrito ("UN PESO", "DOS PESOS"...).
        // OCR es más fiable que la red neuronal para el valor exacto de la moneda.
        if let ml, ml.kind == .coin {
            if ml.value == ocr, ml.confidence >= 0.30 {
                return (ocr, .coin, 0.96, "ocr+ml")
            }
            return (ocr, .coin, 0.95, "ocr")
        }
        // El modelo no tiene clase de $50; OCR es la fuente para ese billete.
        if ocr == 50 { return (50, .bill, 0.92, "ocr") }
        if let ml, ml.kind == .bill, ml.value == ocr, ml.confidence >= 0.30 {
            return (ocr, .bill, max(0.92, ml.confidence), "ocr+ml")
        }
        if let ml, ml.kind == .bill, ml.confidence >= 0.97 {
            return (ml.value, .bill, ml.confidence, "ml")
        }
        return (ocr, .bill, 0.92, "ocr")
    }
    // Umbral más alto para monedas: $1/$2/$5 se confunden entre sí en recortes pequeños.
    if let ml, ml.kind == .coin, ml.confidence >= 0.62 {
        return (ml.value, .coin, ml.confidence, "ml")
    }
    if let ml, ml.confidence >= 0.45 {
        return (ml.value, ml.kind, ml.confidence, "ml")
    }
    return nil
}

func scanMoney(_ image: CGImage, classifier: MoneyClassifier?) -> ScanResult {
    var result = ScanResult()
    guard let small = resizedImage(image, maxSide: 1280) else { return result }

    let smallWidth = CGFloat(small.width)
    let smallHeight = CGFloat(small.height)

    var candidateBoxes: [CGRect] = []

    if ProcessInfo.processInfo.environment["MONEY_NO_RECTS"] == nil {
        let request = VNDetectRectanglesRequest()
        request.maximumObservations = 16
        request.minimumConfidence = 0.4
        request.minimumSize = 0.08
        request.minimumAspectRatio = 0.4
        request.maximumAspectRatio = 3.0
        request.quadratureTolerance = 30

        let handler = VNImageRequestHandler(cgImage: small, orientation: .up, options: [:])
        if (try? handler.perform([request])) != nil {
            var rectangles: [(box: CGRect, area: CGFloat)] = (request.results ?? []).map {
                let box = $0.boundingBox
                return (box, box.width * box.height)
            }
            rectangles.sort { $0.area > $1.area }
            for candidate in rectangles {
                var overlapping = false
                for other in candidateBoxes {
                    let intersection = candidate.box.intersection(other)
                    if intersection.isNull { continue }
                    let intersectionArea = intersection.width * intersection.height
                    let otherArea = other.width * other.height
                    if intersectionArea / candidate.area > 0.6 || intersectionArea / otherArea > 0.6 {
                        overlapping = true
                        break
                    }
                }
                if !overlapping { candidateBoxes.append(candidate.box) }
            }
        }
    }

    // Instancias en primer plano: ayudan a localizar monedas, que no son rectángulos.
    if ProcessInfo.processInfo.environment["MONEY_NO_FG"] == nil {
        let foregroundRequest = VNGenerateForegroundInstanceMaskRequest()
        let handler = VNImageRequestHandler(cgImage: small, orientation: .up, options: [:])
        if (try? handler.perform([foregroundRequest])) != nil,
           let observation = foregroundRequest.results?.first {
            for instance in observation.allInstances {
                guard let mask = try? observation.generateScaledMaskForImage(
                    forInstances: IndexSet(integer: instance), from: handler) else { continue }
                let maskWidth = CVPixelBufferGetWidth(mask)
                let maskHeight = CVPixelBufferGetHeight(mask)
                CVPixelBufferLockBaseAddress(mask, .readOnly)
                defer { CVPixelBufferUnlockBaseAddress(mask, .readOnly) }
                guard let base = CVPixelBufferGetBaseAddress(mask) else { continue }
                let pixels = base.assumingMemoryBound(to: Float32.self)
                var minX = maskWidth, minY = maskHeight, maxX = -1, maxY = -1
                for y in 0..<maskHeight {
                    let row = y * maskWidth
                    for x in 0..<maskWidth where pixels[row + x] > 0.5 {
                        if x < minX { minX = x }
                        if x > maxX { maxX = x }
                        if y < minY { minY = y }
                        if y > maxY { maxY = y }
                    }
                }
                guard maxX > minX, maxY > minY else { continue }
                let boxWidth = CGFloat(maxX - minX + 1) / CGFloat(maskWidth)
                let boxHeight = CGFloat(maxY - minY + 1) / CGFloat(maskHeight)
                let aspect = boxWidth / max(0.0001, boxHeight)
                let area = boxWidth * boxHeight
                guard aspect > 0.6, aspect < 1.6, area > 0.004, area < 0.5 else { continue }
                let box = CGRect(x: CGFloat(minX) / CGFloat(maskWidth),
                                 y: 1 - CGFloat(maxY + 1) / CGFloat(maskHeight),
                                 width: boxWidth,
                                 height: boxHeight)
                // Se agrega sin comparar: el duplicado se resuelve al final por confianza.
                candidateBoxes.append(box)
            }
        }
    }

    let sourceWidth = CGFloat(image.width)
    let sourceHeight = CGFloat(image.height)
    let fullRect = CGRect(x: 0, y: 0, width: sourceWidth, height: sourceHeight)
    var items: [DetectedItem] = []

    for box in candidateBoxes {
        let pixelX = Int(box.minX * sourceWidth)
        let pixelY = Int((1 - box.maxY) * sourceHeight)
        let pixelWidth = max(1, Int(box.width * sourceWidth))
        let pixelHeight = max(1, Int(box.height * sourceHeight))
        let rect = CGRect(x: pixelX, y: pixelY, width: pixelWidth, height: pixelHeight)
            .intersection(fullRect)
        guard rect.width >= 8, rect.height >= 8, let crop = image.cropping(to: rect) else { continue }

        // El clasificador se entrenó con fotos que incluyen margen alrededor del objeto.
        // Ampliamos el recorte antes de clasificar para parecerse a los datos de entrenamiento.
        let marginX = rect.width * 0.22
        let marginY = rect.height * 0.22
        let paddedRect = CGRect(x: rect.minX - marginX,
                                y: rect.minY - marginY,
                                width: rect.width + marginX * 2,
                                height: rect.height + marginY * 2).intersection(fullRect)
        let paddedCrop = image.cropping(to: paddedRect) ?? crop

        // Para monedas pequeñas, llena el frame con solo el objeto (crop cuadrado centrado),
        // igual que las fotos de entrenamiento con el objeto casi a full frame.
        let squareCrop: CGImage? = {
            let w = paddedCrop.width, h = paddedCrop.height
            let side = min(w, h)
            guard side > 0 else { return nil }
            let x = (w - side) / 2
            let y = (h - side) / 2
            return paddedCrop.cropping(to: CGRect(x: x, y: y, width: side, height: side))
        }()

        let isCoinShape = abs(box.width - box.height) < max(box.width, box.height) * 0.35
            && (box.width * box.height) < 0.18

        var lines = recognizeLines(crop)
        var ocrValue = detectBillDenomination(lines: lines)
        if ocrValue == nil { ocrValue = detectCoinDenomination(lines: lines) }
        let mlSource: CGImage = isCoinShape ? (squareCrop ?? paddedCrop) : paddedCrop
        var mlResult = classifier?.classify(mlSource)

        if ocrValue == nil, mlResult == nil, let enlarged = scaledImage(crop, scale: 2) {
            let retryLines = recognizeLines(enlarged, minimumTextHeight: 0.006)
            if let value = detectBillDenomination(lines: retryLines) ?? detectCoinDenomination(lines: retryLines) {
                lines = retryLines
                ocrValue = value
            }
            if ocrValue == nil {
                for orientation in [CGImagePropertyOrientation.right, .down, .left] {
                    let rotated = recognizeLines(enlarged, orientation: orientation, minimumTextHeight: 0.006)
                    if let value = detectBillDenomination(lines: rotated) ?? detectCoinDenomination(lines: rotated) {
                        ocrValue = value
                        break
                    }
                }
            }
            if mlResult == nil {
                mlResult = classifier?.classify(enlarged)
            }
        }

        if let dump = ProcessInfo.processInfo.environment["MONEY_DUMP"] {
            let folder = URL(fileURLWithPath: dump, isDirectory: true)
            try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let name = "crop_\(Int(box.minX * 1000))_\(Int(box.minY * 1000)).png"
            let rep = NSBitmapImageRep(cgImage: paddedCrop)
            if let data = rep.representation(using: .png, properties: [:]) {
                try? data.write(to: folder.appendingPathComponent(name))
            }
            if let info = mlResult {
                print("caja", box, "ml", info.key, info.confidence, "ocr", ocrValue.map(String.init) ?? "-")
            } else {
                print("caja", box, "ml -", "ocr", ocrValue.map(String.init) ?? "-")
            }
        }

        if let resolved = resolveCandidate(ocr: ocrValue, ml: mlResult) {
            // Descarta billetes pequeños detectados solo por la red con baja confianza:
            // suele ser fondo confundido con billete. OCR debe confirmar.
            let boxArea = box.width * box.height
            if resolved.1 == .bill,
               resolved.3 == "ml",
               resolved.2 < 0.72,
               boxArea < 0.14 {
                continue
            }
            items.append(DetectedItem(value: resolved.0,
                                      kind: resolved.1,
                                      confidence: resolved.2,
                                      box: box,
                                      source: resolved.3))
        }
    }

    if !items.isEmpty {
        // Varias fuentes pueden describir el mismo objeto físico. Conserva la más confiable.
        // Para monedas, dos cajas con centros cercanos son la misma moneda aunque no se solapen mucho.
        var deduped: [DetectedItem] = []
        for item in items.sorted(by: { $0.confidence > $1.confidence }) {
            let duplicate = deduped.contains { kept in
                let intersection = kept.box.intersection(item.box)
                if !intersection.isNull {
                    let area = intersection.width * intersection.height
                    let smaller = min(kept.box.width * kept.box.height, item.box.width * item.box.height)
                    if smaller > 0 && area / smaller > 0.55 { return true }
                }
                // Misma moneda detectada en dos cajas vecinas (aunque el ML diga distinto valor):
                // queda la de mayor confianza (ya ordenado por confianza).
                if kept.kind == .coin && item.kind == .coin {
                    let dx = kept.box.midX - item.box.midX
                    let dy = kept.box.midY - item.box.midY
                    let radius = max(kept.box.width, kept.box.height, item.box.width, item.box.height) * 0.75
                    let maxDist = max(radius, 0.16)
                    if hypot(dx, dy) < maxDist { return true }
                }
                return false
            }
            if !duplicate { deduped.append(item) }
        }
        result.items = deduped
        return result
    }

    // Sin rectángulos: una pasada global para billetes inclinados o una moneda.
    let globalLines = recognizeLines(small, minimumTextHeight: 0.006)
    let joined = normalizeText(globalLines.joined(separator: " "))
    let tokens = Set(joined.split(separator: " ").map(String.init))
    let hasBanco = tokens.contains("BANCO") || tokens.contains("MEXICO")
    let hasCoinState = joined.contains("ESTADOS UNIDOS MEXICANOS")

    if hasBanco, let value = detectBillDenomination(lines: globalLines) {
        result.items = [DetectedItem(value: value,
                                     kind: .bill,
                                     confidence: 0.9,
                                     box: CGRect(x: 0.08, y: 0.2, width: 0.84, height: 0.6),
                                     source: "ocr")]
        return result
    }

    if hasCoinState || tokens.contains("PESOS") {
        if let value = detectCoinDenomination(lines: globalLines) {
            result.items = [DetectedItem(value: value,
                                         kind: .coin,
                                         confidence: 0.85,
                                         box: CGRect(x: 0.3, y: 0.3, width: 0.4, height: 0.4),
                                         source: "ocr")]
            return result
        }
    }

    if let ml = classifier?.classify(small), ml.confidence >= 0.5 {
        let side: CGFloat = 0.46
        let box = CGRect(x: 0.5 - side / 2, y: 0.5 - side / 2, width: side, height: side)
        result.items = [DetectedItem(value: ml.value,
                                     kind: ml.kind,
                                     confidence: ml.confidence,
                                     box: box,
                                     source: "ml")]
    }

    return result
}

// MARK: - Vistas reutilizables

final class VideoPreviewView: NSView {
    let previewLayer: AVCaptureVideoPreviewLayer

    init(session: AVCaptureSession) {
        previewLayer = AVCaptureVideoPreviewLayer(session: session)
        super.init(frame: .zero)
        wantsLayer = true
        layer?.backgroundColor = NSColor.black.cgColor
        previewLayer.videoGravity = .resizeAspectFill
        layer?.addSublayer(previewLayer)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) no implementado")
    }

    override func layout() {
        super.layout()
        previewLayer.frame = bounds
    }
}

final class OverlayView: NSView {
    struct Mark {
        let box: CGRect
        let text: String
        let circular: Bool
    }

    var marks: [Mark] = [] {
        didSet { needsDisplay = true }
    }
    var videoSize = CGSize(width: 1280, height: 720) {
        didSet { needsDisplay = true }
    }

    override var isOpaque: Bool { false }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    private func mapped(_ box: CGRect) -> CGRect {
        let scale = max(bounds.width / videoSize.width, bounds.height / videoSize.height)
        let scaledWidth = videoSize.width * scale
        let scaledHeight = videoSize.height * scale
        let offsetX = (bounds.width - scaledWidth) / 2
        let offsetY = (bounds.height - scaledHeight) / 2
        return CGRect(x: box.minX * scaledWidth + offsetX,
                      y: box.minY * scaledHeight + offsetY,
                      width: box.width * scaledWidth,
                      height: box.height * scaledHeight)
    }

    override func draw(_ dirtyRect: NSRect) {
        super.draw(dirtyRect)
        guard !marks.isEmpty else { return }

        for mark in marks {
            let rect = mapped(mark.box)
            guard rect.width > 4, rect.height > 4 else { continue }

            let stroke = NSBezierPath()
            if mark.circular {
                let diameter = min(rect.width, rect.height)
                let circle = CGRect(x: rect.midX - diameter / 2,
                                    y: rect.midY - diameter / 2,
                                    width: diameter,
                                    height: diameter)
                stroke.appendOval(in: circle)
            } else {
                stroke.appendRoundedRect(rect, xRadius: 12, yRadius: 12)
            }
            Palette.yellow.setStroke()
            stroke.lineWidth = 3
            stroke.stroke()

            let attributes: [NSAttributedString.Key: Any] = [
                .font: NSFont.systemFont(ofSize: 13, weight: .bold),
                .foregroundColor: NSColor.black
            ]
            let text = NSAttributedString(string: mark.text, attributes: attributes)
            let textSize = text.size()
            let chipWidth = textSize.width + 20
            let chipHeight: CGFloat = 26
            var chipX = rect.minX
            chipX = max(4, min(chipX, bounds.width - chipWidth - 4))
            var chipY = rect.maxY + 5
            if chipY + chipHeight > bounds.height - 4 {
                chipY = max(4, rect.minY - chipHeight - 5)
            }
            let chip = CGRect(x: chipX, y: chipY, width: chipWidth, height: chipHeight)
            Palette.yellow.setFill()
            NSBezierPath(roundedRect: chip, xRadius: 8, yRadius: 8).fill()
            text.draw(at: CGPoint(x: chip.minX + 10, y: chip.minY + 6))
        }
    }
}

final class SegmentedControl: NSView {
    private var buttons: [NSButton] = []
    private var titles: [String] = []
    var onChange: ((Int) -> Void)?
    var selectedIndex: Int = 0 {
        didSet { restyle() }
    }

    init(titles: [String]) {
        self.titles = titles
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        let stack = NSStackView()
        stack.orientation = .horizontal
        stack.distribution = .fillEqually
        stack.spacing = 10
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: trailingAnchor),
            stack.topAnchor.constraint(equalTo: topAnchor),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor)
        ])

        for (index, title) in titles.enumerated() {
            let button = NSButton(title: title, target: self, action: #selector(tapped(_:)))
            button.tag = index
            button.isBordered = false
            button.wantsLayer = true
            button.layer?.cornerRadius = 12
            button.translatesAutoresizingMaskIntoConstraints = false
            stack.addArrangedSubview(button)
            buttons.append(button)
        }
        restyle()
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) no implementado")
    }

    @objc private func tapped(_ sender: NSButton) {
        selectedIndex = sender.tag
        onChange?(selectedIndex)
    }

    private func restyle() {
        for (index, button) in buttons.enumerated() {
            let title = titles[index]
            let selected = index == selectedIndex
            button.layer?.backgroundColor = selected ? Palette.yellow.cgColor : NSColor.clear.cgColor
            button.layer?.borderWidth = selected ? 0 : 1.5
            button.layer?.borderColor = selected ? NSColor.clear.cgColor : Palette.text.cgColor
            let color = selected ? NSColor.black : Palette.text
            button.attributedTitle = NSAttributedString(
                string: title,
                attributes: [
                    .font: NSFont.systemFont(ofSize: 15, weight: .semibold),
                    .foregroundColor: color
                ]
            )
        }
    }
}

// MARK: - App

final class AppDelegate: NSObject, NSApplicationDelegate, AVCaptureVideoDataOutputSampleBufferDelegate {
    private var window: NSWindow!
    private var rootView: NSView!

    private var cameraScreen: NSView!
    private var sumScreen: NSView!
    private var settingsScreen: NSView!

    private var cameraPreview: VideoPreviewView!
    private var cameraOverlay: OverlayView!
    private var sumPreview: VideoPreviewView!
    private var sumOverlay: OverlayView!

    private var cameraHeadline: NSTextField!
    private var cameraSubtitle: NSTextField!
    private var cameraModeSegment: SegmentedControl!
    private var pauseButton: NSButton!
    private var cameraBadge: NSView!

    private var sumTotalLabel: NSTextField!
    private var sumWordsLabel: NSTextField!
    private var sumCountLabel: NSTextField!
    private var breakdownStack: NSStackView!

    private var settingsModeSegment: SegmentedControl!
    private var settingsSpeedSlider: NSSlider!
    private var settingsRepeatSegment: SegmentedControl!
    private var hapticButton: NSButton!

    private let session = AVCaptureSession()
    private let sessionQueue = DispatchQueue(label: "mx.local.detector.session")
    private let videoQueue = DispatchQueue(label: "mx.local.detector.video")
    private let synthesizer = AVSpeechSynthesizer()
    private let ciContext = CIContext(options: nil)
    private let classifier = MoneyClassifier()

    private var screen: Screen = .camera
    private var previousScreen: Screen = .camera
    private var mode: ReadingMode = .individual
    private var paused = false
    private var voiceRate: Float = 0.48
    private var repeatCooldown: TimeInterval = 8
    private var hapticsEnabled = true

    private var latestResult = ScanResult()
    private var videoSize = CGSize(width: 1280, height: 720)
    private var lastScanTime = 0.0
    private var pendingKey = ""
    private var pendingCount = 0
    private var emptyCount = 0
    private var lastAnnouncedKey = ""
    private var lastSpokenAt = Date.distantPast
    private var cameraHeaderTitle: NSTextField?
    private var sumWordsCache = ""

    private enum Screen {
        case camera
        case sum
        case settings
    }

    private enum ReadingMode: String {
        case individual
        case suma
    }

    // MARK: Ciclo de vida

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        loadPreferences()
        buildWindow()
        buildScreens()
        showScreen(.camera)
        requestCamera()
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }

    private func loadPreferences() {
        let defaults = UserDefaults.standard
        if let savedMode = defaults.string(forKey: "readingMode"),
           let parsed = ReadingMode(rawValue: savedMode) {
            mode = parsed
        }
        if defaults.object(forKey: "voiceRate") != nil {
            voiceRate = Float(defaults.double(forKey: "voiceRate"))
        }
        if defaults.object(forKey: "repeatCooldown") != nil {
            repeatCooldown = defaults.double(forKey: "repeatCooldown")
        }
        if defaults.object(forKey: "hapticsEnabled") != nil {
            hapticsEnabled = defaults.bool(forKey: "hapticsEnabled")
        }
    }

    private func savePreferences() {
        let defaults = UserDefaults.standard
        defaults.set(mode.rawValue, forKey: "readingMode")
        defaults.set(Double(voiceRate), forKey: "voiceRate")
        defaults.set(repeatCooldown, forKey: "repeatCooldown")
        defaults.set(hapticsEnabled, forKey: "hapticsEnabled")
    }

    private func buildMenu() {
        let mainMenu = NSMenu()

        let appItem = NSMenuItem()
        mainMenu.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Acerca de Detector de Billetes",
                        action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)),
                        keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Salir",
                        action: #selector(NSApplication.terminate(_:)),
                        keyEquivalent: "q")
        appItem.submenu = appMenu

        let cameraItem = NSMenuItem()
        mainMenu.addItem(cameraItem)
        let cameraMenu = NSMenu(title: "Cámara")
        cameraMenu.addItem(withTitle: "Reiniciar cámara",
                           action: #selector(restartCamera),
                           keyEquivalent: "r")
        cameraItem.submenu = cameraMenu

        NSApp.mainMenu = mainMenu
    }

    // MARK: Construcción de ventana

    private func buildWindow() {
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 400, height: 830),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered,
                          defer: false)
        window.title = "Detector de Billetes"
        window.minSize = NSSize(width: 380, height: 780)
        window.backgroundColor = Palette.background
        window.isReleasedWhenClosed = false
        window.center()

        rootView = NSView()
        rootView.wantsLayer = true
        rootView.layer?.backgroundColor = Palette.background.cgColor
        window.contentView = rootView
        window.makeKeyAndOrderFront(nil)
    }

    private func buildScreens() {
        cameraScreen = buildCameraScreen()
        sumScreen = buildSumScreen()
        settingsScreen = buildSettingsScreen()

        for view in [cameraScreen!, sumScreen!, settingsScreen!] {
            view.translatesAutoresizingMaskIntoConstraints = false
            rootView.addSubview(view)
            NSLayoutConstraint.activate([
                view.leadingAnchor.constraint(equalTo: rootView.leadingAnchor),
                view.trailingAnchor.constraint(equalTo: rootView.trailingAnchor),
                view.topAnchor.constraint(equalTo: rootView.topAnchor),
                view.bottomAnchor.constraint(equalTo: rootView.bottomAnchor)
            ])
        }
    }

    private func makeCard() -> NSView {
        let view = NSView()
        view.wantsLayer = true
        view.layer?.backgroundColor = Palette.card.cgColor
        view.layer?.cornerRadius = 20
        view.translatesAutoresizingMaskIntoConstraints = false
        return view
    }

    private func makeLabel(_ text: String,
                           size: CGFloat,
                           weight: NSFont.Weight = .regular,
                           color: NSColor = Palette.text,
                           monospacedDigits: Bool = false) -> NSTextField {
        let label = NSTextField(labelWithString: text)
        label.font = monospacedDigits
            ? NSFont.monospacedDigitSystemFont(ofSize: size, weight: weight)
            : NSFont.systemFont(ofSize: size, weight: weight)
        label.textColor = color
        label.translatesAutoresizingMaskIntoConstraints = false
        return label
    }

    private func makeButton(_ title: String,
                            action: Selector,
                            filled: Bool = false,
                            height: CGFloat = 48) -> NSButton {
        let button = NSButton(title: title, target: self, action: action)
        button.isBordered = false
        button.wantsLayer = true
        button.layer?.cornerRadius = 13
        button.layer?.backgroundColor = filled ? Palette.yellow.cgColor : NSColor.clear.cgColor
        button.layer?.borderWidth = filled ? 0 : 1.5
        button.layer?.borderColor = filled ? NSColor.clear.cgColor : Palette.text.cgColor
        button.attributedTitle = NSAttributedString(
            string: title,
            attributes: [
                .font: NSFont.systemFont(ofSize: 16, weight: .semibold),
                .foregroundColor: filled ? NSColor.black : Palette.text
            ]
        )
        button.translatesAutoresizingMaskIntoConstraints = false
        button.heightAnchor.constraint(equalToConstant: height).isActive = true
        return button
    }

    private func makeBadge(_ text: String) -> NSView {
        let container = NSView()
        container.wantsLayer = true
        container.layer?.backgroundColor = Palette.greenBackground.cgColor
        container.layer?.cornerRadius = 12
        container.translatesAutoresizingMaskIntoConstraints = false

        let label = makeLabel(text, size: 12, weight: .semibold, color: Palette.greenText)
        container.addSubview(label)
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: container.leadingAnchor, constant: 12),
            label.trailingAnchor.constraint(equalTo: container.trailingAnchor, constant: -12),
            label.topAnchor.constraint(equalTo: container.topAnchor, constant: 8),
            label.bottomAnchor.constraint(equalTo: container.bottomAnchor, constant: -8)
        ])
        return container
    }

    private func makeTopBar(title: String, actionTitle: String, action: Selector) -> NSView {
        let bar = NSView()
        bar.translatesAutoresizingMaskIntoConstraints = false
        let label = makeLabel(title, size: 28, weight: .bold)
        bar.addSubview(label)
        let button = makeButton(actionTitle, action: action, height: 38)
        button.widthAnchor.constraint(greaterThanOrEqualToConstant: 92).isActive = true
        bar.addSubview(button)
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: bar.leadingAnchor),
            label.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            button.trailingAnchor.constraint(equalTo: bar.trailingAnchor),
            button.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            button.leadingAnchor.constraint(greaterThanOrEqualTo: label.trailingAnchor, constant: 12),
            bar.heightAnchor.constraint(equalToConstant: 42)
        ])
        return bar
    }

    // MARK: Pantalla de cámara

    private func buildCameraScreen() -> NSView {
        let view = NSView()
        view.wantsLayer = true

        let topBar = NSView()
        topBar.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(topBar)

        cameraBadge = makeBadge("Modo local · sin internet")
        topBar.addSubview(cameraBadge)
        let settingsButton = makeButton("Ajustes", action: #selector(openSettings), height: 40)
        settingsButton.widthAnchor.constraint(greaterThanOrEqualToConstant: 96).isActive = true
        topBar.addSubview(settingsButton)
        NSLayoutConstraint.activate([
            cameraBadge.leadingAnchor.constraint(equalTo: topBar.leadingAnchor),
            cameraBadge.centerYAnchor.constraint(equalTo: topBar.centerYAnchor),
            settingsButton.trailingAnchor.constraint(equalTo: topBar.trailingAnchor),
            settingsButton.centerYAnchor.constraint(equalTo: topBar.centerYAnchor),
            topBar.heightAnchor.constraint(equalToConstant: 42)
        ])

        let cameraCard = NSView()
        cameraCard.wantsLayer = true
        cameraCard.layer?.backgroundColor = Palette.card.cgColor
        cameraCard.layer?.cornerRadius = 22
        cameraCard.layer?.masksToBounds = true
        cameraCard.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(cameraCard)

        cameraPreview = VideoPreviewView(session: session)
        cameraPreview.translatesAutoresizingMaskIntoConstraints = false
        cameraCard.addSubview(cameraPreview)

        cameraOverlay = OverlayView()
        cameraOverlay.translatesAutoresizingMaskIntoConstraints = false
        cameraOverlay.videoSize = videoSize
        cameraPreview.addSubview(cameraOverlay)

        let cameraFooter = makeLabel("Vista de la cámara", size: 12, color: Palette.muted)
        cameraCard.addSubview(cameraFooter)

        NSLayoutConstraint.activate([
            cameraPreview.leadingAnchor.constraint(equalTo: cameraCard.leadingAnchor),
            cameraPreview.trailingAnchor.constraint(equalTo: cameraCard.trailingAnchor),
            cameraPreview.topAnchor.constraint(equalTo: cameraCard.topAnchor),
            cameraPreview.bottomAnchor.constraint(equalTo: cameraFooter.topAnchor, constant: -6),

            cameraOverlay.leadingAnchor.constraint(equalTo: cameraPreview.leadingAnchor),
            cameraOverlay.trailingAnchor.constraint(equalTo: cameraPreview.trailingAnchor),
            cameraOverlay.topAnchor.constraint(equalTo: cameraPreview.topAnchor),
            cameraOverlay.bottomAnchor.constraint(equalTo: cameraPreview.bottomAnchor),

            cameraFooter.leadingAnchor.constraint(equalTo: cameraCard.leadingAnchor, constant: 14),
            cameraFooter.bottomAnchor.constraint(equalTo: cameraCard.bottomAnchor, constant: -10)
        ])

        let detectedCard = makeCard()
        view.addSubview(detectedCard)

        let detectedTitle = makeLabel("Detectado ahora", size: 14, color: Palette.muted)
        cameraHeadline = makeLabel("Sin dinero", size: 34, weight: .heavy, color: Palette.yellow)
        cameraSubtitle = makeLabel("Muestra un billete o moneda", size: 15, color: Palette.muted)
        detectedCard.addSubview(detectedTitle)
        detectedCard.addSubview(cameraHeadline)
        detectedCard.addSubview(cameraSubtitle)

        NSLayoutConstraint.activate([
            detectedTitle.leadingAnchor.constraint(equalTo: detectedCard.leadingAnchor, constant: 18),
            detectedTitle.trailingAnchor.constraint(equalTo: detectedCard.trailingAnchor, constant: -18),
            detectedTitle.topAnchor.constraint(equalTo: detectedCard.topAnchor, constant: 14),

            cameraHeadline.leadingAnchor.constraint(equalTo: detectedTitle.leadingAnchor),
            cameraHeadline.trailingAnchor.constraint(equalTo: detectedTitle.trailingAnchor),
            cameraHeadline.topAnchor.constraint(equalTo: detectedTitle.bottomAnchor, constant: 4),

            cameraSubtitle.leadingAnchor.constraint(equalTo: detectedTitle.leadingAnchor),
            cameraSubtitle.trailingAnchor.constraint(equalTo: detectedTitle.trailingAnchor),
            cameraSubtitle.topAnchor.constraint(equalTo: cameraHeadline.bottomAnchor, constant: 2),
            cameraSubtitle.bottomAnchor.constraint(lessThanOrEqualTo: detectedCard.bottomAnchor, constant: -12)
        ])

        cameraModeSegment = SegmentedControl(titles: ["Individual", "Suma"])
        cameraModeSegment.selectedIndex = mode == .individual ? 0 : 1
        cameraModeSegment.onChange = { [weak self] index in
            self?.changeMode(index == 0 ? .individual : .suma, navigate: index == 1)
        }
        view.addSubview(cameraModeSegment)

        let repeatButton = makeButton("Repetir", action: #selector(repeatCurrent))
        pauseButton = makeButton("Pausar", action: #selector(togglePause))
        let buttons = NSStackView(views: [repeatButton, pauseButton])
        buttons.orientation = .horizontal
        buttons.distribution = .fillEqually
        buttons.spacing = 12
        buttons.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(buttons)

        NSLayoutConstraint.activate([
            topBar.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 18),
            topBar.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -18),
            topBar.topAnchor.constraint(equalTo: view.topAnchor, constant: 16),

            cameraCard.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 18),
            cameraCard.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -18),
            cameraCard.topAnchor.constraint(equalTo: topBar.bottomAnchor, constant: 14),

            detectedCard.leadingAnchor.constraint(equalTo: cameraCard.leadingAnchor),
            detectedCard.trailingAnchor.constraint(equalTo: cameraCard.trailingAnchor),
            detectedCard.topAnchor.constraint(equalTo: cameraCard.bottomAnchor, constant: 14),
            detectedCard.heightAnchor.constraint(equalToConstant: 118),

            cameraModeSegment.leadingAnchor.constraint(equalTo: cameraCard.leadingAnchor),
            cameraModeSegment.trailingAnchor.constraint(equalTo: cameraCard.trailingAnchor),
            cameraModeSegment.topAnchor.constraint(equalTo: detectedCard.bottomAnchor, constant: 14),
            cameraModeSegment.heightAnchor.constraint(equalToConstant: 46),

            buttons.leadingAnchor.constraint(equalTo: cameraCard.leadingAnchor),
            buttons.trailingAnchor.constraint(equalTo: cameraCard.trailingAnchor),
            buttons.topAnchor.constraint(equalTo: cameraModeSegment.bottomAnchor, constant: 14),
            buttons.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -18),
            buttons.heightAnchor.constraint(equalToConstant: 52)
        ])

        return view
    }

    // MARK: Pantalla de suma

    private func buildSumScreen() -> NSView {
        let view = NSView()
        view.wantsLayer = true

        let topBar = makeTopBar(title: "Suma acumulada", actionTitle: "Cámara", action: #selector(openCamera))
        view.addSubview(topBar)

        let sceneCard = NSView()
        sceneCard.wantsLayer = true
        sceneCard.layer?.backgroundColor = Palette.card.cgColor
        sceneCard.layer?.cornerRadius = 22
        sceneCard.layer?.masksToBounds = true
        sceneCard.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(sceneCard)

        sumPreview = VideoPreviewView(session: session)
        sumPreview.translatesAutoresizingMaskIntoConstraints = false
        sceneCard.addSubview(sumPreview)

        sumOverlay = OverlayView()
        sumOverlay.translatesAutoresizingMaskIntoConstraints = false
        sumOverlay.videoSize = videoSize
        sumPreview.addSubview(sumOverlay)

        sumCountLabel = makeLabel("0 elementos en escena", size: 12, color: Palette.muted)
        sceneCard.addSubview(sumCountLabel)

        NSLayoutConstraint.activate([
            sumPreview.leadingAnchor.constraint(equalTo: sceneCard.leadingAnchor),
            sumPreview.trailingAnchor.constraint(equalTo: sceneCard.trailingAnchor),
            sumPreview.topAnchor.constraint(equalTo: sceneCard.topAnchor),
            sumPreview.bottomAnchor.constraint(equalTo: sumCountLabel.topAnchor, constant: -6),

            sumOverlay.leadingAnchor.constraint(equalTo: sumPreview.leadingAnchor),
            sumOverlay.trailingAnchor.constraint(equalTo: sumPreview.trailingAnchor),
            sumOverlay.topAnchor.constraint(equalTo: sumPreview.topAnchor),
            sumOverlay.bottomAnchor.constraint(equalTo: sumPreview.bottomAnchor),

            sumCountLabel.leadingAnchor.constraint(equalTo: sceneCard.leadingAnchor, constant: 14),
            sumCountLabel.bottomAnchor.constraint(equalTo: sceneCard.bottomAnchor, constant: -10)
        ])

        let totalCard = makeCard()
        view.addSubview(totalCard)

        let totalTitle = makeLabel("Total en escena", size: 14, color: Palette.muted)
        sumTotalLabel = makeLabel("$0", size: 52, weight: .heavy, color: Palette.yellow)
        sumWordsLabel = makeLabel("Sin elementos", size: 16, color: Palette.muted)
        totalCard.addSubview(totalTitle)
        totalCard.addSubview(sumTotalLabel)
        totalCard.addSubview(sumWordsLabel)

        NSLayoutConstraint.activate([
            totalTitle.leadingAnchor.constraint(equalTo: totalCard.leadingAnchor, constant: 18),
            totalTitle.topAnchor.constraint(equalTo: totalCard.topAnchor, constant: 14),

            sumTotalLabel.leadingAnchor.constraint(equalTo: totalTitle.leadingAnchor),
            sumTotalLabel.trailingAnchor.constraint(equalTo: totalCard.trailingAnchor, constant: -18),
            sumTotalLabel.topAnchor.constraint(equalTo: totalTitle.bottomAnchor, constant: 0),

            sumWordsLabel.leadingAnchor.constraint(equalTo: totalTitle.leadingAnchor),
            sumWordsLabel.trailingAnchor.constraint(equalTo: totalCard.trailingAnchor, constant: -18),
            sumWordsLabel.topAnchor.constraint(equalTo: sumTotalLabel.bottomAnchor, constant: 0),
            sumWordsLabel.bottomAnchor.constraint(lessThanOrEqualTo: totalCard.bottomAnchor, constant: -12)
        ])

        let scrollView = NSScrollView()
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.drawsBackground = false
        scrollView.hasVerticalScroller = true
        scrollView.autohidesScrollers = true
        view.addSubview(scrollView)

        breakdownStack = NSStackView()
        breakdownStack.orientation = .vertical
        breakdownStack.alignment = .width
        breakdownStack.spacing = 10
        breakdownStack.translatesAutoresizingMaskIntoConstraints = false
        scrollView.documentView = breakdownStack

        NSLayoutConstraint.activate([
            breakdownStack.leadingAnchor.constraint(equalTo: scrollView.contentView.leadingAnchor),
            breakdownStack.trailingAnchor.constraint(equalTo: scrollView.contentView.trailingAnchor),
            breakdownStack.topAnchor.constraint(equalTo: scrollView.contentView.topAnchor),
            breakdownStack.widthAnchor.constraint(equalTo: scrollView.contentView.widthAnchor)
        ])

        let resetButton = makeButton("Reiniciar", action: #selector(resetScene))
        let repeatTotalButton = makeButton("Repetir total", action: #selector(repeatTotal), filled: true)
        let actions = NSStackView(views: [resetButton, repeatTotalButton])
        actions.orientation = .horizontal
        actions.distribution = .fillEqually
        actions.spacing = 12
        actions.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(actions)

        NSLayoutConstraint.activate([
            topBar.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 18),
            topBar.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -18),
            topBar.topAnchor.constraint(equalTo: view.topAnchor, constant: 16),

            sceneCard.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 18),
            sceneCard.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -18),
            sceneCard.topAnchor.constraint(equalTo: topBar.bottomAnchor, constant: 14),
            sceneCard.heightAnchor.constraint(equalToConstant: 290),

            totalCard.leadingAnchor.constraint(equalTo: sceneCard.leadingAnchor),
            totalCard.trailingAnchor.constraint(equalTo: sceneCard.trailingAnchor),
            totalCard.topAnchor.constraint(equalTo: sceneCard.bottomAnchor, constant: 14),
            totalCard.heightAnchor.constraint(equalToConstant: 154),

            scrollView.leadingAnchor.constraint(equalTo: sceneCard.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: sceneCard.trailingAnchor),
            scrollView.topAnchor.constraint(equalTo: totalCard.bottomAnchor, constant: 14),
            scrollView.bottomAnchor.constraint(equalTo: actions.topAnchor, constant: -14),

            actions.leadingAnchor.constraint(equalTo: sceneCard.leadingAnchor),
            actions.trailingAnchor.constraint(equalTo: sceneCard.trailingAnchor),
            actions.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -18),
            actions.heightAnchor.constraint(equalToConstant: 52)
        ])

        return view
    }

    // MARK: Pantalla de ajustes

    private func buildSettingsScreen() -> NSView {
        let view = NSView()
        view.wantsLayer = true

        let topBar = makeTopBar(title: "Ajustes", actionTitle: "Volver", action: #selector(closeSettings))
        view.addSubview(topBar)

        let modeCard = makeCard()
        view.addSubview(modeCard)
        let modeTitle = makeLabel("Modo de lectura", size: 16, weight: .semibold)
        modeCard.addSubview(modeTitle)
        settingsModeSegment = SegmentedControl(titles: ["Individual", "Suma"])
        settingsModeSegment.selectedIndex = mode == .individual ? 0 : 1
        settingsModeSegment.onChange = { [weak self] index in
            self?.changeMode(index == 0 ? .individual : .suma, navigate: false)
        }
        modeCard.addSubview(settingsModeSegment)

        NSLayoutConstraint.activate([
            modeTitle.leadingAnchor.constraint(equalTo: modeCard.leadingAnchor, constant: 16),
            modeTitle.topAnchor.constraint(equalTo: modeCard.topAnchor, constant: 14),
            settingsModeSegment.leadingAnchor.constraint(equalTo: modeCard.leadingAnchor, constant: 16),
            settingsModeSegment.trailingAnchor.constraint(equalTo: modeCard.trailingAnchor, constant: -16),
            settingsModeSegment.topAnchor.constraint(equalTo: modeTitle.bottomAnchor, constant: 10),
            settingsModeSegment.heightAnchor.constraint(equalToConstant: 46),
            settingsModeSegment.bottomAnchor.constraint(equalTo: modeCard.bottomAnchor, constant: -16)
        ])

        let voiceCard = makeCard()
        view.addSubview(voiceCard)
        let voiceTitle = makeLabel("Velocidad de la voz", size: 16, weight: .semibold)
        voiceCard.addSubview(voiceTitle)

        let minusButton = makeButton("−", action: #selector(decreaseRate), height: 44)
        minusButton.widthAnchor.constraint(equalToConstant: 48).isActive = true
        voiceCard.addSubview(minusButton)

        settingsSpeedSlider = NSSlider(value: Double(voiceRate), minValue: 0.35, maxValue: 0.62,
                                       target: self, action: #selector(rateChanged(_:)))
        settingsSpeedSlider.isContinuous = true
        settingsSpeedSlider.translatesAutoresizingMaskIntoConstraints = false
        voiceCard.addSubview(settingsSpeedSlider)

        let plusButton = makeButton("+", action: #selector(increaseRate), height: 44)
        plusButton.widthAnchor.constraint(equalToConstant: 48).isActive = true
        voiceCard.addSubview(plusButton)

        NSLayoutConstraint.activate([
            voiceTitle.leadingAnchor.constraint(equalTo: voiceCard.leadingAnchor, constant: 16),
            voiceTitle.topAnchor.constraint(equalTo: voiceCard.topAnchor, constant: 14),

            minusButton.leadingAnchor.constraint(equalTo: voiceCard.leadingAnchor, constant: 16),
            minusButton.topAnchor.constraint(equalTo: voiceTitle.bottomAnchor, constant: 14),

            plusButton.trailingAnchor.constraint(equalTo: voiceCard.trailingAnchor, constant: -16),
            plusButton.centerYAnchor.constraint(equalTo: minusButton.centerYAnchor),

            settingsSpeedSlider.leadingAnchor.constraint(equalTo: minusButton.trailingAnchor, constant: 14),
            settingsSpeedSlider.trailingAnchor.constraint(equalTo: plusButton.leadingAnchor, constant: -14),
            settingsSpeedSlider.centerYAnchor.constraint(equalTo: minusButton.centerYAnchor),

            minusButton.bottomAnchor.constraint(equalTo: voiceCard.bottomAnchor, constant: -16)
        ])

        let repeatCard = makeCard()
        view.addSubview(repeatCard)
        let repeatTitle = makeLabel("Control de repetición", size: 16, weight: .semibold)
        let repeatSubtitle = makeLabel("No repite la misma denominación hasta que cambie o pasen unos segundos.",
                                       size: 13, color: Palette.muted)
        repeatSubtitle.lineBreakMode = .byWordWrapping
        repeatSubtitle.maximumNumberOfLines = 2
        repeatCard.addSubview(repeatTitle)
        repeatCard.addSubview(repeatSubtitle)
        settingsRepeatSegment = SegmentedControl(titles: ["Corto", "Medio", "Largo"])
        settingsRepeatSegment.selectedIndex = cooldownIndex(for: repeatCooldown)
        settingsRepeatSegment.onChange = { [weak self] index in
            guard let self else { return }
            let values: [TimeInterval] = [4, 8, 15]
            self.repeatCooldown = values[max(0, min(index, values.count - 1))]
            self.savePreferences()
        }
        repeatCard.addSubview(settingsRepeatSegment)

        NSLayoutConstraint.activate([
            repeatTitle.leadingAnchor.constraint(equalTo: repeatCard.leadingAnchor, constant: 16),
            repeatTitle.topAnchor.constraint(equalTo: repeatCard.topAnchor, constant: 14),

            repeatSubtitle.leadingAnchor.constraint(equalTo: repeatTitle.leadingAnchor),
            repeatSubtitle.trailingAnchor.constraint(equalTo: repeatCard.trailingAnchor, constant: -16),
            repeatSubtitle.topAnchor.constraint(equalTo: repeatTitle.bottomAnchor, constant: 6),

            settingsRepeatSegment.leadingAnchor.constraint(equalTo: repeatTitle.leadingAnchor),
            settingsRepeatSegment.trailingAnchor.constraint(equalTo: repeatSubtitle.trailingAnchor),
            settingsRepeatSegment.topAnchor.constraint(equalTo: repeatSubtitle.bottomAnchor, constant: 12),
            settingsRepeatSegment.heightAnchor.constraint(equalToConstant: 44),
            settingsRepeatSegment.bottomAnchor.constraint(equalTo: repeatCard.bottomAnchor, constant: -16)
        ])

        let hapticCard = makeCard()
        view.addSubview(hapticCard)
        let hapticTitle = makeLabel("Vibración háptica", size: 16, weight: .semibold)
        let hapticSubtitle = makeLabel("Alertas críticas en móvil", size: 13, color: Palette.muted)
        hapticCard.addSubview(hapticTitle)
        hapticCard.addSubview(hapticSubtitle)

        hapticButton = makeButton(hapticsEnabled ? "Activa" : "Inactiva",
                                  action: #selector(toggleHaptics), filled: hapticsEnabled, height: 40)
        hapticButton.widthAnchor.constraint(greaterThanOrEqualToConstant: 92).isActive = true
        hapticCard.addSubview(hapticButton)

        NSLayoutConstraint.activate([
            hapticTitle.leadingAnchor.constraint(equalTo: hapticCard.leadingAnchor, constant: 16),
            hapticTitle.topAnchor.constraint(equalTo: hapticCard.topAnchor, constant: 16),
            hapticSubtitle.leadingAnchor.constraint(equalTo: hapticTitle.leadingAnchor),
            hapticSubtitle.topAnchor.constraint(equalTo: hapticTitle.bottomAnchor, constant: 2),
            hapticSubtitle.bottomAnchor.constraint(lessThanOrEqualTo: hapticCard.bottomAnchor, constant: -16),

            hapticButton.trailingAnchor.constraint(equalTo: hapticCard.trailingAnchor, constant: -16),
            hapticButton.centerYAnchor.constraint(equalTo: hapticCard.centerYAnchor)
        ])

        let privacyCard = NSView()
        privacyCard.wantsLayer = true
        privacyCard.layer?.backgroundColor = Palette.greenBackground.cgColor
        privacyCard.layer?.cornerRadius = 16
        privacyCard.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(privacyCard)

        let privacyLabel = makeLabel("Todo se procesa en tu dispositivo. La cámara y el modelo funcionan sin internet para proteger tus transacciones.",
                                     size: 13, color: Palette.greenText)
        privacyLabel.lineBreakMode = .byWordWrapping
        privacyLabel.maximumNumberOfLines = 3
        privacyCard.addSubview(privacyLabel)
        NSLayoutConstraint.activate([
            privacyLabel.leadingAnchor.constraint(equalTo: privacyCard.leadingAnchor, constant: 14),
            privacyLabel.trailingAnchor.constraint(equalTo: privacyCard.trailingAnchor, constant: -14),
            privacyLabel.topAnchor.constraint(equalTo: privacyCard.topAnchor, constant: 14),
            privacyLabel.bottomAnchor.constraint(equalTo: privacyCard.bottomAnchor, constant: -14)
        ])

        NSLayoutConstraint.activate([
            topBar.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 18),
            topBar.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -18),
            topBar.topAnchor.constraint(equalTo: view.topAnchor, constant: 16),

            modeCard.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 18),
            modeCard.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -18),
            modeCard.topAnchor.constraint(equalTo: topBar.bottomAnchor, constant: 14),

            voiceCard.leadingAnchor.constraint(equalTo: modeCard.leadingAnchor),
            voiceCard.trailingAnchor.constraint(equalTo: modeCard.trailingAnchor),
            voiceCard.topAnchor.constraint(equalTo: modeCard.bottomAnchor, constant: 12),

            repeatCard.leadingAnchor.constraint(equalTo: modeCard.leadingAnchor),
            repeatCard.trailingAnchor.constraint(equalTo: modeCard.trailingAnchor),
            repeatCard.topAnchor.constraint(equalTo: voiceCard.bottomAnchor, constant: 12),

            hapticCard.leadingAnchor.constraint(equalTo: modeCard.leadingAnchor),
            hapticCard.trailingAnchor.constraint(equalTo: modeCard.trailingAnchor),
            hapticCard.topAnchor.constraint(equalTo: repeatCard.bottomAnchor, constant: 12),

            privacyCard.leadingAnchor.constraint(equalTo: modeCard.leadingAnchor),
            privacyCard.trailingAnchor.constraint(equalTo: modeCard.trailingAnchor),
            privacyCard.topAnchor.constraint(equalTo: hapticCard.bottomAnchor, constant: 12),
            privacyCard.bottomAnchor.constraint(lessThanOrEqualTo: view.bottomAnchor, constant: -18)
        ])

        return view
    }

    // MARK: Navegación y preferencias

    private func showScreen(_ screen: Screen) {
        self.screen = screen
        cameraScreen.isHidden = screen != .camera
        sumScreen.isHidden = screen != .sum
        settingsScreen.isHidden = screen != .settings
        refreshUI()
    }

    @objc private func openSettings() {
        previousScreen = screen
        showScreen(.settings)
    }

    @objc private func closeSettings() {
        showScreen(previousScreen)
    }

    @objc private func openCamera() {
        showScreen(.camera)
    }

    private func changeMode(_ newMode: ReadingMode, navigate: Bool) {
        mode = newMode
        cameraModeSegment.selectedIndex = newMode == .individual ? 0 : 1
        settingsModeSegment.selectedIndex = cameraModeSegment.selectedIndex
        savePreferences()
        if navigate {
            showScreen(.sum)
        } else {
            refreshUI()
        }
    }

    private func cooldownIndex(for seconds: TimeInterval) -> Int {
        if seconds <= 5 { return 0 }
        if seconds <= 10 { return 1 }
        return 2
    }

    @objc private func rateChanged(_ sender: NSSlider) {
        voiceRate = Float(sender.doubleValue)
        savePreferences()
    }

    @objc private func decreaseRate() {
        voiceRate = max(0.35, voiceRate - 0.04)
        settingsSpeedSlider.doubleValue = Double(voiceRate)
        savePreferences()
    }

    @objc private func increaseRate() {
        voiceRate = min(0.62, voiceRate + 0.04)
        settingsSpeedSlider.doubleValue = Double(voiceRate)
        savePreferences()
    }

    @objc private func toggleHaptics() {
        hapticsEnabled.toggle()
        hapticButton.attributedTitle = NSAttributedString(
            string: hapticsEnabled ? "Activa" : "Inactiva",
            attributes: [
                .font: NSFont.systemFont(ofSize: 15, weight: .semibold),
                .foregroundColor: hapticsEnabled ? NSColor.black : Palette.text
            ]
        )
        hapticButton.layer?.backgroundColor = hapticsEnabled ? Palette.yellow.cgColor : NSColor.clear.cgColor
        hapticButton.layer?.borderWidth = hapticsEnabled ? 0 : 1.5
        hapticButton.layer?.borderColor = hapticsEnabled ? NSColor.clear.cgColor : Palette.text.cgColor
        savePreferences()
    }

    // MARK: Cámara

    private func requestCamera() {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            startCamera()
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { granted in
                DispatchQueue.main.async {
                    if granted {
                        self.startCamera()
                    } else {
                        self.showCameraError("Permiso de cámara denegado. Actívalo en Ajustes del Sistema, Privacidad y seguridad, Cámara.")
                    }
                }
            }
        default:
            showCameraError("Sin acceso a la cámara. Actívalo en Ajustes del Sistema, Privacidad y seguridad, Cámara.")
        }
    }

    private func startCamera() {
        sessionQueue.async {
            self.session.beginConfiguration()
            self.session.sessionPreset = .hd1280x720

            for input in self.session.inputs {
                self.session.removeInput(input)
            }
            for output in self.session.outputs {
                self.session.removeOutput(output)
            }

            guard let device = AVCaptureDevice.default(for: .video),
                  let input = try? AVCaptureDeviceInput(device: device),
                  self.session.canAddInput(input) else {
                self.session.commitConfiguration()
                DispatchQueue.main.async {
                    self.showCameraError("No se encontró una cámara disponible.")
                }
                return
            }
            self.session.addInput(input)

            let output = AVCaptureVideoDataOutput()
            output.alwaysDiscardsLateVideoFrames = true
            output.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
            output.setSampleBufferDelegate(self, queue: self.videoQueue)
            if self.session.canAddOutput(output) {
                self.session.addOutput(output)
            }

            self.session.commitConfiguration()
            self.session.startRunning()
        }
    }

    @objc private func restartCamera() {
        sessionQueue.async {
            if self.session.isRunning {
                self.session.stopRunning()
            }
            DispatchQueue.main.async {
                self.startCamera()
            }
        }
    }

    private func showCameraError(_ message: String) {
        cameraHeadline.stringValue = "Sin cámara"
        cameraSubtitle.stringValue = message
    }

    func captureOutput(_ output: AVCaptureOutput,
                       didOutput sampleBuffer: CMSampleBuffer,
                       from connection: AVCaptureConnection) {
        guard !paused else { return }
        let now = CACurrentMediaTime()
        guard now - lastScanTime > 0.55 else { return }
        lastScanTime = now
        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }

        let width = CVPixelBufferGetWidth(pixelBuffer)
        let height = CVPixelBufferGetHeight(pixelBuffer)
        if videoSize.width != CGFloat(width) || videoSize.height != CGFloat(height) {
            videoSize = CGSize(width: width, height: height)
            DispatchQueue.main.async {
                self.cameraOverlay.videoSize = self.videoSize
                self.sumOverlay.videoSize = self.videoSize
            }
        }

        let ciImage = CIImage(cvPixelBuffer: pixelBuffer)
        guard let cgImage = ciContext.createCGImage(ciImage, from: ciImage.extent) else { return }
        let result = scanMoney(cgImage, classifier: classifier)
        DispatchQueue.main.async {
            self.apply(result)
        }
    }

    // MARK: Resultados, voz y UI

    private func apply(_ result: ScanResult) {
        latestResult = result

        if result.isEmpty {
            pendingKey = ""
            pendingCount = 0
            emptyCount += 1
            if emptyCount == 3 {
                lastAnnouncedKey = ""
            }
            refreshUI()
            return
        }

        emptyCount = 0
        if result.key == pendingKey {
            pendingCount += 1
        } else {
            pendingKey = result.key
            pendingCount = 1
        }

        if pendingCount >= 2 {
            let now = Date()
            let isNew = result.key != lastAnnouncedKey
            let cooled = now.timeIntervalSince(lastSpokenAt) >= repeatCooldown
            if isNew || cooled {
                announce(result)
                lastAnnouncedKey = result.key
                lastSpokenAt = now
            }
        }

        refreshUI()
    }

    private func announce(_ result: ScanResult) {
        guard !paused else { return }
        let text: String
        if mode == .suma {
            text = "Total: \(result.total) pesos"
        } else if let primary = result.primary {
            text = "\(primary.kind.noun) de \(primary.value) pesos"
        } else {
            return
        }
        speak(text)
        if hapticsEnabled {
            NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now)
        }
    }

    private func speak(_ text: String) {
        synthesizer.stopSpeaking(at: .immediate)
        let utterance = AVSpeechUtterance(string: text)
        utterance.voice = AVSpeechSynthesisVoice(language: "es-MX")
        utterance.rate = voiceRate
        synthesizer.speak(utterance)
    }

    @objc private func repeatCurrent() {
        if mode == .suma {
            repeatTotal()
            return
        }
        guard let primary = latestResult.primary else {
            speak("Sin dinero a la vista")
            return
        }
        speak("\(primary.kind.noun) de \(primary.value) pesos")
    }

    @objc private func repeatTotal() {
        guard !latestResult.isEmpty else {
            speak("Sin elementos en escena")
            return
        }
        speak("Total: \(latestResult.total) pesos")
    }

    @objc private func togglePause() {
        paused.toggle()
        let title = paused ? "Reanudar" : "Pausar"
        pauseButton.attributedTitle = NSAttributedString(
            string: title,
            attributes: [
                .font: NSFont.systemFont(ofSize: 16, weight: .semibold),
                .foregroundColor: Palette.text
            ]
        )
        if paused {
            synthesizer.stopSpeaking(at: .immediate)
        } else {
            lastScanTime = 0
        }
    }

    @objc private func resetScene() {
        latestResult = ScanResult()
        pendingKey = ""
        pendingCount = 0
        lastAnnouncedKey = ""
        refreshUI()
    }

    private func refreshUI() {
        let items = latestResult.items
        let marks = items.map {
            OverlayView.Mark(box: $0.box,
                             text: "\($0.label) · \(Int(($0.confidence * 100).rounded()))%",
                             circular: $0.kind == .coin)
        }
        cameraOverlay.marks = marks
        sumOverlay.marks = marks

        if let primary = latestResult.primary {
            cameraHeadline.stringValue = currencyWords(primary.value)
            cameraSubtitle.stringValue = "\(primary.detail) · \(Int((primary.confidence * 100).rounded()))%"
        } else {
            cameraHeadline.stringValue = "Sin dinero"
            cameraSubtitle.stringValue = "Muestra un billete o moneda"
        }

        sumTotalLabel.stringValue = "$\(formattedAmount(latestResult.total))"
        sumWordsLabel.stringValue = latestResult.isEmpty ? "Sin elementos" : currencyWords(latestResult.total)
        let count = items.count
        sumCountLabel.stringValue = count == 1 ? "1 elemento en escena" : "\(count) elementos en escena"

        rebuildBreakdown()
    }

    private func rebuildBreakdown() {
        for subview in breakdownStack.arrangedSubviews {
            breakdownStack.removeArrangedSubview(subview)
            subview.removeFromSuperview()
        }

        let aggregates = latestResult.aggregates
        if aggregates.isEmpty {
            breakdownStack.addArrangedSubview(makeBreakdownRow(title: "Sin elementos", count: nil))
            return
        }

        for aggregate in aggregates {
            let title = "\(aggregate.kind.noun) $\(formattedAmount(aggregate.value))"
            breakdownStack.addArrangedSubview(makeBreakdownRow(title: title, count: aggregate.count))
        }
    }

    private func makeBreakdownRow(title: String, count: Int?) -> NSView {
        let row = NSView()
        row.wantsLayer = true
        row.layer?.backgroundColor = Palette.cardAlt.cgColor
        row.layer?.cornerRadius = 12
        row.translatesAutoresizingMaskIntoConstraints = false
        row.heightAnchor.constraint(equalToConstant: 52).isActive = true

        let label = makeLabel(title, size: 17, weight: .regular)
        row.addSubview(label)

        let valueLabel: NSTextField
        if let count {
            valueLabel = makeLabel("× \(count)", size: 17, weight: .bold)
        } else {
            valueLabel = makeLabel("", size: 17, weight: .bold, color: Palette.muted)
        }
        row.addSubview(valueLabel)

        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: row.leadingAnchor, constant: 16),
            label.centerYAnchor.constraint(equalTo: row.centerYAnchor),
            valueLabel.trailingAnchor.constraint(equalTo: row.trailingAnchor, constant: -16),
            valueLabel.centerYAnchor.constraint(equalTo: row.centerYAnchor),
            label.trailingAnchor.constraint(lessThanOrEqualTo: valueLabel.leadingAnchor, constant: -8)
        ])
        return row
    }
}

// MARK: - Modo de prueba

let arguments = CommandLine.arguments
if let index = arguments.firstIndex(of: "--once"), index + 1 < arguments.count {
    let path = arguments[index + 1]
    guard let image = NSImage(contentsOfFile: path),
          let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
        FileHandle.standardError.write("No se pudo abrir la imagen\n".data(using: .utf8)!)
        exit(1)
    }
    let result = scanMoney(cgImage, classifier: MoneyClassifier())
    print("Total: $\(formattedAmount(result.total))")
    print(result.aggregates.map { "\($0.kind.noun) $\($0.value) x\($0.count)" }.joined(separator: " · "))
    for item in result.items {
        print(String(format: "  %@ $%d conf=%.2f fuente=%@ caja=(%.2f,%.2f,%.2f,%.2f)", item.kind.noun, item.value, item.confidence, item.source, item.box.minX, item.box.minY, item.box.width, item.box.height))
    }
    exit(0)
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
