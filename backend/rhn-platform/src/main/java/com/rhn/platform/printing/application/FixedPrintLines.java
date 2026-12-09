package com.rhn.platform.printing.application;

import org.openpdf.text.Font;

import java.util.ArrayList;
import java.util.List;

/** Wraps each column with the same font metrics used to draw the fixed physical lines. */
final class FixedPrintLines {
    static final float TEXT_LEADING = 1.15f;

    private FixedPrintLines() {}

    static int textLinesPerRow(Object configured) {
        return configured instanceof Number number && number.doubleValue() == 2 ? 2 : 1;
    }

    static List<String> wrap(String text, Font font, float availableWidth) {
        List<String> lines = new ArrayList<>();
        for (String paragraph : text.split("\\R", -1)) {
            int start = 0;
            float width = 0;
            for (int index = 0; index < paragraph.length();) {
                int codePoint = paragraph.codePointAt(index);
                float glyphWidth = font.getBaseFont().getWidthPoint(codePoint, font.getSize());
                if (glyphWidth > availableWidth) {
                    throw new IllegalArgumentException("Column is narrower than a glyph");
                }
                if (width + glyphWidth > availableWidth) {
                    lines.add(paragraph.substring(start, index));
                    start = index;
                    width = 0;
                }
                width += glyphWidth;
                index += Character.charCount(codePoint);
            }
            lines.add(paragraph.substring(start));
        }
        return List.copyOf(lines);
    }
}
