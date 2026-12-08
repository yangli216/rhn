package com.rhn.platform.printing.application;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;

/**
 * Pure-Java ISO/IEC 18004 QR Code matrix generator (Byte mode, Error Correction Level M, Versions 1..10).
 * Keeps zero extra Maven dependencies while rendering crisp vector QR codes into OpenPDF.
 */
final class QrCodeMatrix {
    private static final int[] TOTAL_CODEWORDS = {0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346};
    private static final int[] ECC_PER_BLOCK_M = {0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26};
    private static final int[] NUM_BLOCKS_M = {0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5};
    private static final int[][] ALIGNMENT_POSITIONS = {
            {}, {}, {6, 18}, {6, 22}, {6, 26}, {6, 30}, {6, 34},
            {6, 22, 38}, {6, 24, 42}, {6, 26, 46}, {6, 28, 50}
    };

    private final int size;
    private final boolean[][] modules;
    private final boolean[][] functionMask;

    private QrCodeMatrix(int version) {
        this.size = version * 4 + 17;
        this.modules = new boolean[size][size];
        this.functionMask = new boolean[size][size];
    }

    int size() {
        return size;
    }

    boolean get(int x, int y) {
        return modules[y][x];
    }

    static QrCodeMatrix encode(String text) {
        byte[] data = (text == null ? "" : text).getBytes(StandardCharsets.UTF_8);
        int version = selectVersion(data.length);
        byte[] allCodewords = buildDataAndEcc(version, data);
        QrCodeMatrix qr = new QrCodeMatrix(version);
        qr.drawFunctionPatterns(version);
        qr.drawCodewords(allCodewords);
        int bestMask = 0;
        int bestPenalty = Integer.MAX_VALUE;
        for (int mask = 0; mask < 8; mask++) {
            qr.applyMask(mask);
            qr.drawFormatBits(mask);
            int penalty = qr.penaltyScore();
            if (penalty < bestPenalty) {
                bestPenalty = penalty;
                bestMask = mask;
            }
            qr.applyMask(mask);
        }
        qr.applyMask(bestMask);
        qr.drawFormatBits(bestMask);
        return qr;
    }

    private static int selectVersion(int byteLength) {
        for (int version = 1; version <= 10; version++) {
            int totalBits = (TOTAL_CODEWORDS[version] - ECC_PER_BLOCK_M[version] * NUM_BLOCKS_M[version]) * 8;
            int headerBits = 4 + (version <= 9 ? 8 : 16);
            if (headerBits + byteLength * 8 <= totalBits) return version;
        }
        throw new IllegalArgumentException("QR code payload exceeds maximum supported capacity (213 UTF-8 bytes)");
    }

    private static byte[] buildDataAndEcc(int version, byte[] data) {
        int totalCodewords = TOTAL_CODEWORDS[version];
        int eccPerBlock = ECC_PER_BLOCK_M[version];
        int numBlocks = NUM_BLOCKS_M[version];
        int dataCodewords = totalCodewords - eccPerBlock * numBlocks;

        BitBuffer bits = new BitBuffer(dataCodewords * 8);
        bits.append(0b0100, 4); // Byte mode
        bits.append(data.length, version <= 9 ? 8 : 16);
        for (byte b : data) bits.append(b & 0xFF, 8);
        bits.append(0, Math.min(4, dataCodewords * 8 - bits.bitLength));
        while (bits.bitLength % 8 != 0) bits.append(0, 1);
        for (int pad = 0; bits.bitLength < dataCodewords * 8; pad++) {
            bits.append((pad & 1) == 0 ? 0xEC : 0x11, 8);
        }

        byte[] raw = bits.toBytes();
        int shortBlocks = numBlocks - totalCodewords % numBlocks;
        int shortBlockLen = totalCodewords / numBlocks;
        byte[][] dataBlocks = new byte[numBlocks][];
        byte[][] eccBlocks = new byte[numBlocks][];
        byte[] divisor = reedSolomonDivisor(eccPerBlock);

        int offset = 0;
        for (int i = 0; i < numBlocks; i++) {
            int datLen = shortBlockLen - eccPerBlock + (i < shortBlocks ? 0 : 1);
            dataBlocks[i] = Arrays.copyOfRange(raw, offset, offset + datLen);
            offset += datLen;
            eccBlocks[i] = reedSolomonRemainder(dataBlocks[i], divisor);
        }

        byte[] result = new byte[totalCodewords];
        int idx = 0;
        int maxDataLen = shortBlockLen - eccPerBlock + (shortBlocks < numBlocks ? 1 : 0);
        for (int i = 0; i < maxDataLen; i++) {
            for (int b = 0; b < numBlocks; b++) {
                if (i < dataBlocks[b].length) result[idx++] = dataBlocks[b][i];
            }
        }
        for (int i = 0; i < eccPerBlock; i++) {
            for (int b = 0; b < numBlocks; b++) {
                result[idx++] = eccBlocks[b][i];
            }
        }
        return result;
    }

    private void drawFunctionPatterns(int version) {
        for (int i = 0; i < size; i++) {
            setFunctionModule(6, i, i % 2 == 0);
            setFunctionModule(i, 6, i % 2 == 0);
        }
        drawFinderPattern(3, 3);
        drawFinderPattern(size - 4, 3);
        drawFinderPattern(3, size - 4);
        int[] align = ALIGNMENT_POSITIONS[version];
        for (int i = 0; i < align.length; i++) {
            for (int j = 0; j < align.length; j++) {
                boolean nearFinder = (i == 0 && j == 0)
                        || (i == 0 && j == align.length - 1)
                        || (i == align.length - 1 && j == 0);
                if (!nearFinder) drawAlignmentPattern(align[i], align[j]);
            }
        }
        drawFormatBits(0);
        if (version >= 7) drawVersionBits(version);
    }

    private void drawFinderPattern(int cx, int cy) {
        for (int dy = -4; dy <= 4; dy++) {
            for (int dx = -4; dx <= 4; dx++) {
                int x = cx + dx, y = cy + dy;
                if (x >= 0 && x < size && y >= 0 && y < size) {
                    int dist = Math.max(Math.abs(dx), Math.abs(dy));
                    setFunctionModule(x, y, dist != 2 && dist != 4);
                }
            }
        }
    }

    private void drawAlignmentPattern(int cx, int cy) {
        for (int dy = -2; dy <= 2; dy++) {
            for (int dx = -2; dx <= 2; dx++) {
                setFunctionModule(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) != 1);
            }
        }
    }

    private void drawFormatBits(int mask) {
        int data = (0 << 3) | mask; // EC Level M = 00
        int rem = data;
        for (int i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
        int bits = ((data << 10) | rem) ^ 0x5412;
        for (int i = 0; i <= 5; i++) setFunctionModule(8, i, ((bits >>> i) & 1) != 0);
        setFunctionModule(8, 7, ((bits >>> 6) & 1) != 0);
        setFunctionModule(8, 8, ((bits >>> 7) & 1) != 0);
        setFunctionModule(7, 8, ((bits >>> 8) & 1) != 0);
        for (int i = 9; i < 15; i++) setFunctionModule(14 - i, 8, ((bits >>> i) & 1) != 0);
        for (int i = 0; i < 8; i++) setFunctionModule(size - 1 - i, 8, ((bits >>> i) & 1) != 0);
        for (int i = 8; i < 15; i++) setFunctionModule(8, size - 15 + i, ((bits >>> i) & 1) != 0);
        setFunctionModule(8, size - 8, true);
    }

    private void drawVersionBits(int version) {
        int rem = version;
        for (int i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
        int bits = (version << 12) | rem;
        for (int i = 0; i < 18; i++) {
            boolean bit = ((bits >>> i) & 1) != 0;
            int a = size - 11 + i % 3;
            int b = i / 3;
            setFunctionModule(a, b, bit);
            setFunctionModule(b, a, bit);
        }
    }

    private void drawCodewords(byte[] data) {
        int i = 0;
        for (int right = size - 1; right >= 1; right -= 2) {
            if (right == 6) right = 5;
            for (int vert = 0; vert < size; vert++) {
                for (int j = 0; j < 2; j++) {
                    int x = right - j;
                    boolean upward = ((right + 1) & 2) == 0;
                    int y = upward ? size - 1 - vert : vert;
                    if (!functionMask[y][x] && i < data.length * 8) {
                        modules[y][x] = ((data[i >>> 3] >>> (7 - (i & 7))) & 1) != 0;
                        i++;
                    }
                }
            }
        }
    }

    private void applyMask(int mask) {
        for (int y = 0; y < size; y++) {
            for (int x = 0; x < size; x++) {
                if (functionMask[y][x]) continue;
                boolean invert = switch (mask) {
                    case 0 -> (x + y) % 2 == 0;
                    case 1 -> y % 2 == 0;
                    case 2 -> x % 3 == 0;
                    case 3 -> (x + y) % 3 == 0;
                    case 4 -> (x / 3 + y / 2) % 2 == 0;
                    case 5 -> x * y % 2 + x * y % 3 == 0;
                    case 6 -> (x * y % 2 + x * y % 3) % 2 == 0;
                    default -> ((x + y) % 2 + x * y % 3) % 2 == 0;
                };
                if (invert) modules[y][x] = !modules[y][x];
            }
        }
    }

    private int penaltyScore() {
        int score = 0;
        for (int y = 0; y < size; y++) {
            int runLen = 1;
            for (int x = 1; x < size; x++) {
                if (modules[y][x] == modules[y][x - 1]) {
                    runLen++;
                    if (runLen == 5) score += 3;
                    else if (runLen > 5) score += 1;
                } else runLen = 1;
            }
        }
        for (int x = 0; x < size; x++) {
            int runLen = 1;
            for (int y = 1; y < size; y++) {
                if (modules[y][x] == modules[y - 1][x]) {
                    runLen++;
                    if (runLen == 5) score += 3;
                    else if (runLen > 5) score += 1;
                } else runLen = 1;
            }
        }
        for (int y = 0; y < size - 1; y++) {
            for (int x = 0; x < size - 1; x++) {
                boolean c = modules[y][x];
                if (c == modules[y][x + 1] && c == modules[y + 1][x] && c == modules[y + 1][x + 1]) score += 3;
            }
        }
        return score;
    }

    private void setFunctionModule(int x, int y, boolean isDark) {
        modules[y][x] = isDark;
        functionMask[y][x] = true;
    }

    private static byte[] reedSolomonDivisor(int degree) {
        byte[] result = new byte[degree];
        result[degree - 1] = 1;
        int root = 1;
        for (int i = 0; i < degree; i++) {
            for (int j = 0; j < result.length; j++) {
                result[j] = (byte) gfMultiply(result[j] & 0xFF, root);
                if (j + 1 < result.length) result[j] ^= result[j + 1];
            }
            root = gfMultiply(root, 0x02);
        }
        return result;
    }

    private static byte[] reedSolomonRemainder(byte[] data, byte[] divisor) {
        byte[] result = new byte[divisor.length];
        for (byte b : data) {
            int factor = (b ^ result[0]) & 0xFF;
            System.arraycopy(result, 1, result, 0, result.length - 1);
            result[result.length - 1] = 0;
            for (int i = 0; i < result.length; i++) {
                result[i] ^= (byte) gfMultiply(divisor[i] & 0xFF, factor);
            }
        }
        return result;
    }

    private static int gfMultiply(int x, int y) {
        int z = 0;
        for (int i = 7; i >= 0; i--) {
            z = (z << 1) ^ ((z >>> 7) * 0x11D);
            z ^= ((y >>> i) & 1) * x;
        }
        return z;
    }

    private static final class BitBuffer {
        private final byte[] bytes;
        private int bitLength;

        BitBuffer(int capacityBits) {
            this.bytes = new byte[(capacityBits + 7) / 8];
        }

        void append(int val, int len) {
            for (int i = len - 1; i >= 0; i--) {
                if (((val >>> i) & 1) != 0) bytes[bitLength >>> 3] |= (byte) (1 << (7 - (bitLength & 7)));
                bitLength++;
            }
        }

        byte[] toBytes() {
            return bytes;
        }
    }
}
