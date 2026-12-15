// Used by the installed Windows reader driver on its STA thread.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.Runtime.InteropServices;

public static class ReaderSelectionPixels
{
    [DllImport("user32.dll", SetLastError = true)]
    public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr window, uint flags);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();

    public static Rectangle Crop(double x, double y, double width, double height)
    {
        // UIA reports physical pixels. Round inward, excluding partial edge pixels.
        // Include four unselected pixels immediately to the right within this edit.
        if (!(width >= 8 && width <= 256 && height >= 6 && height <= 64))
            throw new InvalidOperationException("Unexpected bounds for the selected eight-character word.");
        return Rectangle.FromLTRB(checked((int)Math.Ceiling(x)), checked((int)Math.Ceiling(y)),
            checked((int)Math.Floor(x + width) + 4), checked((int)Math.Floor(y + height)));
    }

    private static void CheckWindow(IntPtr workspace, Rectangle crop)
    {
        if (GetForegroundWindow() != workspace)
            throw new InvalidOperationException("The reader lost foreground during pixel sampling.");
        foreach (int x in new[] { crop.Left, crop.Left + crop.Width / 2, crop.Right - 1 })
            foreach (int y in new[] { crop.Top, crop.Top + crop.Height / 2, crop.Bottom - 1 })
                if (GetAncestor(WindowFromPoint(new Point(x, y)), 2 /* GA_ROOT */) != workspace)
                    throw new InvalidOperationException("The sampled region is covered by another window.");
    }

    public static string Capture(IntPtr workspace, Rectangle crop, bool dark)
    {
        CheckWindow(workspace, crop);
        using (var image = new Bitmap(crop.Width, crop.Height))
        {
            using (var graphics = Graphics.FromImage(image))
                graphics.CopyFromScreen(crop.Location, Point.Empty, crop.Size, CopyPixelOperation.SourceCopy);
            CheckWindow(workspace, crop);
            return Measure(crop.Width, crop.Height, (x, y) => image.GetPixel(x, y), dark);
        }
    }

    private static double Linear(byte value)
    {
        double s = value / 255.0;
        return s <= 0.04045 ? s / 12.92 : Math.Pow((s + 0.055) / 1.055, 2.4);
    }

    private static double Luminance(Color c)
    {
        return 0.2126 * Linear(c.R) + 0.7152 * Linear(c.G) + 0.0722 * Linear(c.B);
    }

    private static int Mode(Dictionary<int, int> counts)
    {
        int mode = 0, most = 0;
        foreach (var pair in counts)
            if (pair.Value > most) { mode = pair.Key; most = pair.Value; }
        return mode;
    }

    private sealed class Ink
    {
        public int Count;
        public readonly HashSet<int> Rows = new HashSet<int>();
        public readonly HashSet<int> Columns = new HashSet<int>();
    }

    public static string Measure(int width, int height, Func<int, int, Color> pixel, bool dark)
    {
        var selected = new Dictionary<int, int>();
        var field = new Dictionary<int, int>();
        for (int y = 1; y < height - 1; y++)
            for (int x = 1; x < width; x++)
            {
                // Keep one spare pixel between the two populations at fractional DPI.
                if (x == width - 5 || x == width - 4) continue;
                var counts = x < width - 5 ? selected : field;
                int color = pixel(x, y).ToArgb(), n;
                counts.TryGetValue(color, out n);
                counts[color] = n + 1;
            }
        int fill = Mode(selected), surface = Mode(field);
        var background = Color.FromArgb(fill);
        var adjacent = Color.FromArgb(surface);
        if (selected[fill] < (width - 6) * (height - 2) / 3 || field[surface] < 2 * (height - 2) ||
            (dark ? Luminance(adjacent) >= 0.20 : Luminance(adjacent) <= 0.60) ||
            Math.Max(Math.Abs(background.R - adjacent.R),
                Math.Max(Math.Abs(background.G - adjacent.G), Math.Abs(background.B - adjacent.B))) < 16)
            throw new InvalidOperationException("The selection fill, adjacent field, or effective desktop appearance was not confirmed.");

        // UIA line bounds can include an unselected strip or a caret. Only count
        // strokes surrounded by selection fill in both their row and column.
        var firstX = new int[height]; var lastX = new int[height];
        var firstY = new int[width]; var lastY = new int[width];
        for (int y = 1; y < height - 1; y++)
            for (int x = 1; x < width - 5; x++)
                if (pixel(x, y).ToArgb() == fill)
                {
                    if (firstX[y] == 0) firstX[y] = x;
                    if (firstY[x] == 0) firstY[x] = y;
                    lastX[y] = x;
                    lastY[x] = y;
                }
        var inks = new Dictionary<int, Ink>();
        for (int y = 1; y < height - 1; y++)
            for (int x = firstX[y] + 1; x < lastX[y]; x++)
            {
                if (y <= firstY[x] || y >= lastY[x]) continue;
                int color = pixel(x, y).ToArgb();
                if (color == fill) continue;
                Ink stroke;
                if (!inks.TryGetValue(color, out stroke)) inks[color] = stroke = new Ink();
                stroke.Count++;
                stroke.Columns.Add(x);
                stroke.Rows.Add(y);
            }
        double ratio = 1, fillLuminance = Luminance(background);
        int ink = fill, columns = 0, rows = 0;
        foreach (var pair in inks)
        {
            var stroke = pair.Value;
            if (stroke.Count < 8 || stroke.Columns.Count < 4 || stroke.Rows.Count < 3) continue;
            double l = Luminance(Color.FromArgb(pair.Key));
            double contrast = (Math.Max(l, fillLuminance) + 0.05) / (Math.Min(l, fillLuminance) + 0.05);
            if (contrast > ratio)
            {
                ratio = contrast;
                ink = pair.Key;
                columns = stroke.Columns.Count;
                rows = stroke.Rows.Count;
            }
        }
        string observed = string.Format(CultureInfo.InvariantCulture,
            "{0}, {1}x{2} physical pixels, fill #{3:X6}, glyph #{4:X6}, glyph across {5} columns / {6} rows, contrast {7:F2}:1",
            dark ? "dark" : "light", width, height, fill & 0xffffff, ink & 0xffffff, columns, rows, ratio);
        if (ratio < 4.5)
            throw new InvalidOperationException("Unqualified Find selection: " + observed);
        return observed;
    }
}
