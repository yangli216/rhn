package com.rhn.platform.printing.application;

import org.openpdf.text.Font;
import org.openpdf.text.pdf.BaseFont;
import org.springframework.stereotype.Component;

import java.awt.Color;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** Loads bundled and optional Simplified Chinese font families and detects unrenderable glyphs. */
@Component
class PrintFontLibrary {
    static final String FAMILY_NOTO_SANS_SC = "NOTO_SANS_SC";
    static final String FAMILY_SONG = "SONG";
    static final String FAMILY_FANGSONG = "FANGSONG";
    static final String FAMILY_KAITI = "KAITI";

    private static final String REGULAR_PATH = "fonts/ttf/NotoSansSC/NotoSansSC-Regular.ttf";
    private static final String BOLD_PATH = "fonts/ttf/NotoSansSC/NotoSansSC-Bold.ttf";

    private final BaseFont regular;
    private final BaseFont bold;
    private final boolean trueBoldAvailable;
    private final Map<String, FontFamilyEntry> families;

    PrintFontLibrary() {
        this.regular = loadFont(REGULAR_PATH, "NotoSansSC-Regular.ttf", true);
        BaseFont loadedBold = loadFont(BOLD_PATH, "NotoSansSC-Bold.ttf", false);
        this.bold = loadedBold != null ? loadedBold : this.regular;
        this.trueBoldAvailable = loadedBold != null;

        Map<String, FontFamilyEntry> registry = new LinkedHashMap<>();
        FontFamilyEntry sans = new FontFamilyEntry(this.regular, this.bold, this.trueBoldAvailable);
        registry.put(FAMILY_NOTO_SANS_SC, sans);

        FontFamilyEntry song = resolveOptionalFamily(
                List.of("NotoSerifSC-Regular.ttf", "Songti.ttc,0", "simsun.ttc,0"),
                List.of("fonts/ttf/NotoSerifSC/NotoSerifSC-Regular.ttf"),
                List.of(
                        "/System/Library/Fonts/Supplemental/Songti.ttc,0",
                        "/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc,2",
                        "/usr/share/fonts/truetype/arphic/uming.ttc,0",
                        "C:/Windows/Fonts/simsun.ttc,0"
                ),
                List.of("NotoSerifSC-Bold.ttf", "Songti.ttc,2"),
                List.of("fonts/ttf/NotoSerifSC/NotoSerifSC-Bold.ttf"),
                List.of("/System/Library/Fonts/Supplemental/Songti.ttc,2"),
                sans
        );
        registry.put(FAMILY_SONG, song);

        FontFamilyEntry fang = resolveOptionalFamily(
                List.of("FangSong.ttf", "STFangsong.ttf", "simfang.ttf"),
                List.of("fonts/ttf/FangSong/FangSong.ttf"),
                List.of(
                        "/System/Library/Fonts/Supplemental/STFangsong.ttf",
                        "/Library/Fonts/STFangsong.ttf",
                        "C:/Windows/Fonts/simfang.ttf"
                ),
                List.of(), List.of(), List.of(),
                song
        );
        registry.put(FAMILY_FANGSONG, fang);

        FontFamilyEntry kai = resolveOptionalFamily(
                List.of("Kaiti.ttf", "Kaiti.ttc,0", "STKaiti.ttf", "simkai.ttf"),
                List.of("fonts/ttf/Kaiti/Kaiti.ttf"),
                List.of(
                        "/System/Library/Fonts/Supplemental/Kaiti.ttc,0",
                        "/Library/Fonts/Kaiti.ttc,0",
                        "/System/Library/Fonts/Supplemental/STKaiti.ttf",
                        "C:/Windows/Fonts/simkai.ttf"
                ),
                List.of("Kaiti.ttc,2"), List.of(), List.of("/System/Library/Fonts/Supplemental/Kaiti.ttc,2"),
                song
        );
        registry.put(FAMILY_KAITI, kai);
        this.families = Map.copyOf(registry);
    }

    private FontFamilyEntry resolveOptionalFamily(List<String> envCandidates,
                                                  List<String> classpathCandidates,
                                                  List<String> systemCandidates,
                                                  List<String> boldEnvCandidates,
                                                  List<String> boldClasspathCandidates,
                                                  List<String> boldSystemCandidates,
                                                  FontFamilyEntry fallback) {
        BaseFont reg = tryLoadAny(envCandidates, classpathCandidates, systemCandidates);
        if (reg == null) {
            return fallback;
        }
        BaseFont bld = tryLoadAny(boldEnvCandidates, boldClasspathCandidates, boldSystemCandidates);
        return new FontFamilyEntry(reg, bld != null ? bld : reg, bld != null);
    }

    private BaseFont tryLoadAny(List<String> envCandidates,
                                List<String> classpathCandidates,
                                List<String> systemCandidates) {
        String customDir = System.getenv("RHN_PRINT_FONTS_DIR");
        if (customDir != null && !customDir.isBlank()) {
            for (String candidate : envCandidates) {
                BaseFont loaded = loadFileFont(customDir + "/" + candidate);
                if (loaded != null) return loaded;
            }
        }
        for (String cp : classpathCandidates) {
            BaseFont loaded = loadFont(cp, Path.of(cp).getFileName().toString(), false);
            if (loaded != null) return loaded;
        }
        for (String sys : systemCandidates) {
            BaseFont loaded = loadFileFont(sys);
            if (loaded != null) return loaded;
        }
        return null;
    }

    private BaseFont loadFileFont(String spec) {
        if (spec == null || spec.isBlank()) return null;
        int comma = spec.lastIndexOf(',');
        String filePath = comma > 0 ? spec.substring(0, comma) : spec;
        if (!Files.isRegularFile(Path.of(filePath))) {
            return null;
        }
        try {
            return BaseFont.createFont(spec, BaseFont.IDENTITY_H, BaseFont.EMBEDDED);
        } catch (Exception ignored) {
            return null;
        }
    }

    private BaseFont loadFont(String resourcePath, String fontName, boolean required) {
        try (var stream = PrintFontLibrary.class.getClassLoader().getResourceAsStream(resourcePath)) {
            if (stream == null) {
                if (required) throw new IllegalStateException("Bundled font is missing: " + resourcePath);
                return null;
            }
            return BaseFont.createFont(fontName, BaseFont.IDENTITY_H, BaseFont.EMBEDDED,
                    true, stream.readAllBytes(), null);
        } catch (RuntimeException exception) {
            throw exception;
        } catch (Exception exception) {
            if (required) throw new IllegalStateException("Cannot initialize bundled PDF font: " + resourcePath, exception);
            return null;
        }
    }

    BaseFont regularBaseFont() {
        return regular;
    }

    boolean isTrueBoldAvailable() {
        return trueBoldAvailable;
    }

    static String normalizeFamily(String raw) {
        if (raw == null || raw.isBlank()) return FAMILY_NOTO_SANS_SC;
        String upper = raw.trim().toUpperCase(Locale.ROOT);
        return switch (upper) {
            case "SONG", "SONGTI", "SIMSUN", "SERIF", "NOTO_SERIF_SC", "NOTOSERIFSC" -> FAMILY_SONG;
            case "FANG", "FANGSONG", "SIMFANG", "STFANGSONG" -> FAMILY_FANGSONG;
            case "KAI", "KAITI", "SIMKAI", "STKAITI" -> FAMILY_KAITI;
            default -> FAMILY_NOTO_SANS_SC;
        };
    }

    Font font(float size, boolean isBold, Color color) {
        return font(FAMILY_NOTO_SANS_SC, size, isBold, color);
    }

    Font font(String fontFamily, float size, boolean isBold, Color color) {
        FontFamilyEntry entry = families.getOrDefault(normalizeFamily(fontFamily), families.get(FAMILY_NOTO_SANS_SC));
        if (isBold && entry.trueBold()) {
            return new Font(entry.bold(), size, Font.NORMAL, color);
        }
        return new Font(entry.regular(), size, isBold ? Font.BOLD : Font.NORMAL, color);
    }

    Set<String> findMissingGlyphs(String text) {
        return findMissingGlyphs(FAMILY_NOTO_SANS_SC, text);
    }

    Set<String> findMissingGlyphs(String fontFamily, String text) {
        if (text == null || text.isEmpty()) return Set.of();
        BaseFont target = families.getOrDefault(normalizeFamily(fontFamily), families.get(FAMILY_NOTO_SANS_SC)).regular();
        Set<String> missing = new LinkedHashSet<>();
        int index = 0;
        while (index < text.length()) {
            int codePoint = text.codePointAt(index);
            int charCount = Character.charCount(codePoint);
            if (!Character.isWhitespace(codePoint) && !Character.isISOControl(codePoint)) {
                if (codePoint > 0xFFFF || !target.charExists(codePoint)) {
                    missing.add(new String(Character.toChars(codePoint)));
                    if (missing.size() >= 10) break;
                }
            }
            index += charCount;
        }
        return missing;
    }

    private record FontFamilyEntry(BaseFont regular, BaseFont bold, boolean trueBold) {}
}
