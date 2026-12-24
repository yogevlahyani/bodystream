package com.samsung.android.service.health.tracking.data;

import java.util.List;

public class ValueKey<T> {
    public static class AccelerometerSet {
        public static final ValueKey<Integer> ACCELEROMETER_X = new ValueKey<>();
        public static final ValueKey<Integer> ACCELEROMETER_Y = new ValueKey<>();
        public static final ValueKey<Integer> ACCELEROMETER_Z = new ValueKey<>();
    }

    public static class EcgSet {
        public static final ValueKey<Float> ECG_MV = new ValueKey<>();
        public static final ValueKey<Integer> LEAD_OFF = new ValueKey<>();
        public static final ValueKey<Integer> PPG_GREEN = new ValueKey<>();
        public static final ValueKey<Integer> SEQUENCE = new ValueKey<>();
    }

    public static class HeartRateSet {
        public static final ValueKey<Integer> HEART_RATE = new ValueKey<>();
        public static final ValueKey<Integer> HEART_RATE_STATUS = new ValueKey<>();
        public static final ValueKey<List<Integer>> IBI_LIST = new ValueKey<>();
        public static final ValueKey<List<Integer>> IBI_STATUS_LIST = new ValueKey<>();
    }

    public static class PpgSet {
        public static final ValueKey<Integer> PPG_GREEN = new ValueKey<>();
        public static final ValueKey<Integer> GREEN_STATUS = new ValueKey<>();
        public static final ValueKey<Integer> PPG_IR = new ValueKey<>();
        public static final ValueKey<Integer> IR_STATUS = new ValueKey<>();
        public static final ValueKey<Integer> PPG_RED = new ValueKey<>();
        public static final ValueKey<Integer> RED_STATUS = new ValueKey<>();
    }

    public static class SkinTemperatureSet {
        public static final ValueKey<Float> OBJECT_TEMPERATURE = new ValueKey<>();
        public static final ValueKey<Float> AMBIENT_TEMPERATURE = new ValueKey<>();
        public static final ValueKey<Integer> STATUS = new ValueKey<>();
    }

    public static class SpO2Set {
        public static final ValueKey<Integer> HEART_RATE = new ValueKey<>();
        public static final ValueKey<Integer> SPO2 = new ValueKey<>();
        public static final ValueKey<Integer> STATUS = new ValueKey<>();
    }
}
