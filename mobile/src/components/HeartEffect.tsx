import React, { useEffect, useRef } from "react";
import { Animated, Dimensions, StyleSheet, Text, View } from "react-native";

const { width, height } = Dimensions.get("window");

interface Props {
  trigger: number;
}

export default function HeartEffect({ trigger }: Props) {
  const anims = useRef(
    Array.from({ length: 8 }).map((_, i) => ({
      y: new Animated.Value(0),
      opacity: new Animated.Value(0),
      scale: new Animated.Value(0.6),
      xOffset: (i - 3.5) * (width / 10),
      emoji: ["❤️", "💖", "💕", "✨", "🥰", "💓", "💘", "💋"][i % 8],
    }))
  ).current;

  useEffect(() => {
    if (!trigger) return;
    anims.forEach((item, idx) => {
      item.y.setValue(0);
      item.opacity.setValue(1);
      item.scale.setValue(0.6);

      Animated.parallel([
        Animated.timing(item.y, {
          toValue: -height * 0.55 - idx * 18,
          duration: 1600 + idx * 120,
          useNativeDriver: true,
        }),
        Animated.sequence([
          Animated.spring(item.scale, {
            toValue: 1.25,
            useNativeDriver: true,
          }),
          Animated.timing(item.opacity, {
            toValue: 0,
            duration: 900,
            useNativeDriver: true,
          }),
        ]),
      ]).start();
    });
  }, [trigger, anims]);

  if (!trigger) return null;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {anims.map((item, idx) => (
        <Animated.View
          key={idx}
          style={[
            styles.heart,
            {
              left: width / 2 + item.xOffset,
              opacity: item.opacity,
              transform: [{ translateY: item.y }, { scale: item.scale }],
            },
          ]}
        >
          <Text style={styles.emoji}>{item.emoji}</Text>
        </Animated.View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  heart: {
    position: "absolute",
    bottom: 90,
  },
  emoji: {
    fontSize: 28,
  },
});
