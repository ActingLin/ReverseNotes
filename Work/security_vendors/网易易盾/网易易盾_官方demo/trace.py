# -*- coding: utf-8 -*-
"""
@File    : trace.py
@Author  : Elliot Lin
@Date    : 2026/11/22 17:15
@Project : ReverseNotes
@Github  : https://github.com/ActingLin/ReverseNotes
@Desc    : 
"""
import math
import random
import numpy as np


class BezierTrajectory:
    @staticmethod
    def create_bezier_curve(control_points):
        num_control_points = len(control_points)

        def bezier_curve_func(x):
            t = ((x - control_points[0][0]) / (control_points[-1][0] - control_points[0][0]))
            y = np.array([0, 0], dtype=np.float64)
            for i in range(len(control_points)):
                y += control_points[i] * ((math.factorial(num_control_points - 1) / (
                        math.factorial(i) * math.factorial(num_control_points - 1 - i))) * math.pow(t, i) * math.pow(
                    (1 - t), num_control_points - 1 - i))
            return y[1]

        return bezier_curve_func

    def _type(self, type, x, point_count):
        x_coordinates = []
        step_size = (x[1] - x[0]) / point_count
        if type == 0:
            for i in range(point_count):
                x_coordinates.append(i * step_size)
            if step_size >= 0:
                x_coordinates = x_coordinates[::-1]
        elif type == 1:
            for i in range(point_count):
                x_coordinates.append(1 * ((i * step_size) ** 2))
            x_coordinates = x_coordinates[::-1]
        elif type == 2:
            for i in range(point_count):
                x_coordinates.append(1 * ((i * step_size - x[1]) ** 2))

        elif type == 3:
            control_points = [np.array([0, 0]), np.array([(x[1] - x[0]) * 0.8, (x[1] - x[0]) * 0.6]),
                              np.array([x[1] - x[0], 0])]
            func = self.create_bezier_curve(control_points)
            x_coordinates = [0]
            for i in range(1, point_count):
                x_coordinates.append(func(i * step_size) + x_coordinates[-1])
            if step_size >= 0:
                x_coordinates = x_coordinates[::-1]
        x_coordinates = np.abs(np.array(x_coordinates) - max(x_coordinates))
        normalized_x_coords = ((x_coordinates - x_coordinates[x_coordinates.argmin()]) / (
                x_coordinates[x_coordinates.argmax()] - x_coordinates[x_coordinates.argmin()])) * (x[1] - x[0]) + x[0]
        normalized_x_coords[0] = x[0]
        normalized_x_coords[-1] = x[1]
        return normalized_x_coords

    def get_fun(self, control_points):
        """

        :param control_points: 传入P点
        :return: 返回公式
        """
        bezier_control_points = []
        for point in control_points:
            bezier_control_points.append(np.array(point))
        return self.create_bezier_curve(bezier_control_points)

    def simulation(self, start, end, degree=1, deviation=0, bias=0.5):
        """

        :param start:开始点的坐标 如 start = [0, 0]
        :param end:结束点的坐标 如 end = [100, 100]
        :param degree:几阶贝塞尔曲线，越大越复杂 如 degree = 4
        :param deviation:轨迹上下波动的范围 如 deviation = 10
        :param bias:波动范围的分布位置 如 bias = 0.5
        :return:返回一个字典equation对应该曲线的方程，P对应贝塞尔曲线的影响点
        """
        start = np.array(start)
        end = np.array(end)
        segments = []
        if degree != 1:
            e = (1 - bias) / (degree - 1)
            segments = [[bias + e * i, bias + e * (i + 1)] for i in range(degree - 1)]

        control_points_list = [start]

        sign_factor = random.choice([-1, 1])
        direction_counter = 0
        for segment in segments:
            px1 = start[0] + (end[0] - start[0]) * (random.random() * (segment[1] - segment[0]) + (segment[0]))
            p = np.array([px1, self.create_bezier_curve([start, end])(px1) + sign_factor * deviation])
            control_points_list.append(p)
            direction_counter += 1
            if direction_counter >= 2:
                direction_counter = 0
                sign_factor = -1 * sign_factor

        control_points_list.append(end)
        return {"equation": self.create_bezier_curve(control_points_list), "P": np.array(control_points_list)}

    def track_array(self, start, end, point_count, degree=1, deviation=0, bias=0.5, type=0, oscillation_count=0,
                    oscillation_range=10):
        """
        :param start:开始点的坐标 如 start = [0, 0]
        :param end:结束点的坐标 如 end = [100, 100]
        :param point_count:返回的数组的轨迹点的数量 point_count = 150
        :param degree:几阶贝塞尔曲线，越大越复杂 如 degree = 4
        :param deviation:轨迹上下波动的范围 如 deviation = 10
        :param bias:波动范围的分布位置 如 bias = 0.5
        :param type:0表示均速滑动，1表示先慢后快，2表示先快后慢，3表示先慢中间快后慢 如 type = 1
        :param oscillation_count:在终点来回摆动的次数
        :param oscillation_range:在终点来回摆动的范围
        :return:返回一个字典trackArray对应轨迹数组，P对应贝塞尔曲线的影响点
        """
        trajectory_points = []
        bezier_func = self.simulation(start, end, degree, deviation, bias)
        control_points_array = bezier_func['P']
        bezier_func = bezier_func["equation"]
        if oscillation_count != 0:
            oscillation_point_count = round(point_count * 0.2 / (oscillation_count + 1))
            point_count -= (oscillation_point_count * (oscillation_count + 1))

            x_track_array = self._type(type, [start[0], end[0]], point_count)
            for x_coord in x_track_array:
                trajectory_points.append([x_coord, bezier_func(x_coord)])
            oscillation_step = oscillation_range / oscillation_count
            direction_flag = 0
            current_end_point = np.copy(end)
            for i in range(oscillation_count):
                if direction_flag == 0:
                    oscillation_point = np.array([end[0] + (oscillation_range - oscillation_step * i),
                                                  ((end[1] - start[1]) / (end[0] - start[0])) * (
                                                          end[0] + (oscillation_range - oscillation_step * i)) + (
                                                          end[1] - ((end[1] - start[1]) / (end[0] - start[0])) *
                                                          end[0])])
                    direction_flag = 1
                else:
                    oscillation_point = np.array([end[0] - (oscillation_range - oscillation_step * i),
                                                  ((end[1] - start[1]) / (end[0] - start[0])) * (
                                                          end[0] - (oscillation_range - oscillation_step * i)) + (
                                                          end[1] - ((end[1] - start[1]) / (end[0] - start[0])) *
                                                          end[0])])
                    direction_flag = 0
                # print(oscillation_point)
                y = self.track_array(current_end_point, oscillation_point, oscillation_point_count, degree=2,
                                     deviation=0, bias=0.5, type=0, oscillation_count=0, oscillation_range=10)
                trajectory_points += y['trackArray'].tolist()
                current_end_point = oscillation_point
            y = self.track_array(current_end_point, end, oscillation_point_count, degree=2, deviation=0, bias=0.5,
                                 type=0, oscillation_count=0, oscillation_range=10)
            trajectory_points += y['trackArray'].tolist()

        else:
            x_track_array = self._type(type, [start[0], end[0]], point_count)
            for x_coord in x_track_array:
                trajectory_points.append([x_coord, bezier_func(x_coord)])
        return {"trackArray": np.array(trajectory_points), "P": control_points_array}

    def generate_trajectory(self, slider_x):
        trajectory_points = self.track_array([4, 0], [slider_x + 10, 2], slider_x + 25, type=0, oscillation_count=0,
                                             oscillation_range=2,
                                             deviation=10, degree=4)['trackArray']

        # print(trajectory_points)
        start_time = 132
        trajectory_list = []
        for point in trajectory_points.tolist():
            start_time += random.randint(50, 80)
            trajectory_point = [int(point[0]), int(point[1]), start_time, 1]
            # print(trajectory_point)
            trajectory_list.append(trajectory_point)
        return trajectory_list


if __name__ == '__main__':
    # 线性算法
    track_generator = BezierTrajectory()
    print(track_generator.generate_trajectory(42))  # 101为滑动距离

